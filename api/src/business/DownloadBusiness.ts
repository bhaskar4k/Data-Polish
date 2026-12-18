import fs from "fs";
import path from "path";
import { ConnectionPool } from "../data-access-layer/database";
import { FileUploadStatus } from "../enum/FileUploadStatus";
import { DatasetDetailRow, DatasetDownloadPlan, DatasetRawDownloadPlan } from "../entity/DatasetEntity";
import { DatasetHistoryExportRow } from "../entity/AuditEntity";
import { GenerateExcelPayload } from "../entity/CommonEntity";
import { BuildDatasetDownloadFolderPath, BuildDatasetHistoryDownloadFolderPath, BuildIngestVersionedFilePath, BuildRawFilePath, SanitizeDownloadBaseName } from "../util/DatasetUtil";
import { FormatDateTime } from "../util/DateUtil";
import { CommonBusiness } from "./CommonBusiness";
import { AuditBusiness } from "./AuditBusiness";
import { Status, TrueFalse } from "../enum/CommonEnum";
import { DownloadedFileType } from "../enum/DownloadedFileType";
import { RunPython } from "../python-manager/PythonManager";
import { Logger } from "../log/Logger";



const PythonProcessingTimeoutMs = Number(process.env.DATASET_PROCESSING_TIMEOUT_MS) || 30 * 60 * 1000;



export class DownloadBusiness {
    /* Returns the path and download name of the raw file the user uploaded, in its original type.
    Works for unprocessed datasets too. Returns an error message on failure. */
    static async UnprocessedDatasetDownloadPlan(DatasetId: number): Promise<DatasetRawDownloadPlan | string> {
        const pool = await ConnectionPool;

        // Reads the dataset's name, type and upload status
        const [rows] = await pool.query<DatasetDetailRow[]>(
            `SELECT id, dataset_uid, filename, extension, status
             FROM T_DATASET
             WHERE id = ?
             LIMIT 1`,
            [DatasetId]
        );

        const dataset = rows[0];
        if (!dataset) {
            return "Dataset not found.";
        }

        if (dataset.status !== FileUploadStatus.COMPLETED) {
            return "Dataset upload is not completed yet.";
        }

        // Checks the raw file is still in the RAW folder
        const filePath = BuildRawFilePath(dataset.dataset_uid, dataset.extension);
        if (!fs.existsSync(filePath)) {
            return "Raw dataset file is missing on disk.";
        }

        // Downloads under the dataset's name, not the name stored on disk
        const suggestedDownloadName = `${SanitizeDownloadBaseName(dataset.filename)}${dataset.extension}`;

        return {
            datasetUid: dataset.dataset_uid,
            filePath,
            suggestedDownloadName
        };
    }


    /* Generates the download file(s) of a processed dataset version (Excel, CSV or Parquet) in a temp folder.
    The UI then calls DownloadIngestedDataset to fetch them. Returns true, or an error message on failure. */
    static async PrepareDownloadIngestedDataset(UserId: number, DatasetUid: string, DatasetVersion: number, DownloadedFileTypeValue: number): Promise<boolean | string> {
        const datasetIdOrError = await CommonBusiness.ResolveDatasetOwnership(DatasetUid, UserId, Status.Active);
        if (typeof datasetIdOrError === "string") {
            return datasetIdOrError;
        }

        const versionOrError = await CommonBusiness.ResolveDatasetVersionOwnership(datasetIdOrError, DatasetVersion, UserId, Status.Active);
        if (typeof versionOrError === "string") {
            return versionOrError;
        }

        if (DownloadedFileTypeValue !== DownloadedFileType.Excel
            && DownloadedFileTypeValue !== DownloadedFileType.CSV
            && DownloadedFileTypeValue !== DownloadedFileType.Parquet) {
            return "Invalid download file type.";
        }

        if (versionOrError.is_processed !== TrueFalse.True) {
            return "Dataset version is not processed yet.";
        }

        const pool = await ConnectionPool;

        // Reads the dataset's name for the download file name
        const [rows] = await pool.query<DatasetDetailRow[]>(
            `SELECT id, dataset_uid, filename
             FROM T_DATASET
             WHERE id = ?
             LIMIT 1`,
            [datasetIdOrError]
        );

        const dataset = rows[0];

        // Asks Python to write the download file(s) from this version's parquet file
        const response = await RunPython<boolean>(
            "GenerateDownloadableIngestedDatasetFile",
            {
                IngestDatasetFilepath: BuildIngestVersionedFilePath(dataset.dataset_uid, DatasetVersion),
                DestinationFolderpath: BuildDatasetDownloadFolderPath(UserId, dataset.dataset_uid, DatasetVersion),
                GeneratedFileName: SanitizeDownloadBaseName(dataset.filename),
                DownloadedFileType: DownloadedFileTypeValue
            },
            PythonProcessingTimeoutMs
        );

        if (!response.success || response.data !== true) {
            await Logger.Error("PrepareDownloadIngestedDataset Python Error", new Error(response.message), UserId);
            return "Could not prepare the dataset for download. Please try again.";
        }

        return true;
    }


    /* Returns what to send for a prepared processed download: the CSV/Parquet file's path,
    or for Excel the folder to zip and the zip's name. Returns an error message on failure. */
    static async ResolveDownloadIngestedDataset(UserId: number, DatasetUid: string, DatasetVersion: number, DownloadedFileTypeValue: number): Promise<DatasetDownloadPlan | string> {
        const datasetIdOrError = await CommonBusiness.ResolveDatasetOwnership(DatasetUid, UserId, Status.Active);
        if (typeof datasetIdOrError === "string") {
            return datasetIdOrError;
        }

        const versionOrError = await CommonBusiness.ResolveDatasetVersionOwnership(datasetIdOrError, DatasetVersion, UserId, Status.Active);
        if (typeof versionOrError === "string") {
            return versionOrError;
        }

        if (versionOrError.is_processed !== TrueFalse.True) {
            return "Dataset version is not processed yet.";
        }

        // Picks the extension of the chosen file type; Excel has none since it is zipped
        let selectedExtension: string;
        if (DownloadedFileTypeValue === DownloadedFileType.CSV) {
            selectedExtension = ".csv";
        } else if (DownloadedFileTypeValue === DownloadedFileType.Parquet) {
            selectedExtension = ".parquet";
        } else if (DownloadedFileTypeValue === DownloadedFileType.Excel) {
            selectedExtension = ".zip";
        } else {
            return "Invalid download file type.";
        }

        const pool = await ConnectionPool;

        // Reads the dataset's name, which Python used for the generated file names
        const [rows] = await pool.query<DatasetDetailRow[]>(
            `SELECT id, dataset_uid, filename
             FROM T_DATASET
             WHERE id = ?
             LIMIT 1`,
            [datasetIdOrError]
        );

        const destinationFolderPath = BuildDatasetDownloadFolderPath(UserId, DatasetUid, DatasetVersion);
        const baseFileName = SanitizeDownloadBaseName(rows[0].filename);
        const fullDownloadedFileName = `${baseFileName}${selectedExtension}`;

        // Sends the whole folder as a zip for Excel
        if (DownloadedFileTypeValue === DownloadedFileType.Excel) {
            if (!fs.existsSync(destinationFolderPath)) {
                return "Download has not been prepared. Please try again.";
            }

            // Sends the one workbook directly, or all chunks as a zip
            const excelFiles = fs.readdirSync(destinationFolderPath).filter((file) => file.toLowerCase().endsWith(".xlsx"));

            if (excelFiles.length === 0) {
               return "Download has not been prepared. Please try again.";
            }

            if (excelFiles.length === 1) {
                return {
                    isArchive: false,
                    filePath: path.join(destinationFolderPath, excelFiles[0]),
                    fileName: `${baseFileName}.xlsx`
                };
            }

            return {
                isArchive: true,
                folderPath: destinationFolderPath,
                fileName: fullDownloadedFileName
            };
        }

        // Sends the single CSV or Parquet file
        const filePath = path.join(destinationFolderPath, fullDownloadedFileName);
        if (!fs.existsSync(filePath)) {
            return "Download has not been prepared. Please try again.";
        }

        return {
            isArchive: false,
            filePath,
            fileName: fullDownloadedFileName
        };
    }


    /* Generates an Excel file of a dataset's history through Python and returns what to send:
    the single .xlsx file, or a zip when the history spans several Excel chunks. Returns an error message on failure. */
    static async PrepareDatasetHistoryDownload(UserId: number, DatasetUid: string): Promise<DatasetDownloadPlan | string> {
        const datasetIdOrError = await CommonBusiness.ResolveDatasetOwnership(DatasetUid, UserId, Status.Active);
        if (typeof datasetIdOrError === "string") {
            return datasetIdOrError;
        }

        const history = await AuditBusiness.GetDatasetHistory(UserId, DatasetUid);
        if (typeof history === "string") {
            return history;
        }

        if (history.length === 0) {
            return "This dataset has no history to download.";
        }

        const pool = await ConnectionPool;

        // Reads the dataset's name for the file name
        const [rows] = await pool.query<DatasetDetailRow[]>(
            `SELECT id, dataset_uid, filename
             FROM T_DATASET
             WHERE id = ?
             LIMIT 1`,
            [datasetIdOrError]
        );

        const baseFileName = `${SanitizeDownloadBaseName(rows[0].filename)} - History`;
        const folderPath = BuildDatasetHistoryDownloadFolderPath(UserId, DatasetUid);

        // Builds the rows and their Excel headers, one column per row property
        const generatedRows: DatasetHistoryExportRow[] = history.map((item) => ({
            action: item.action,
            actionMessage: item.actionMessage ?? "",
            createdOn: FormatDateTime(item.createdOn)
        }));

        const payload: GenerateExcelPayload = {
            GeneratedColumnInfo: [
                { dataframe_column_name: "action", renamed_column_name: "Action" },
                { dataframe_column_name: "actionMessage", renamed_column_name: "Details" },
                { dataframe_column_name: "createdOn", renamed_column_name: "Date" }
            ],
            GeneratedRowInfo: generatedRows,
            GeneratedFolderPath: folderPath,
            GeneratedFileName: baseFileName
        };

        // Asks Python to write the Excel file(s) into the history download folder
        const response = await RunPython<boolean>("GenerateDownloadableExcelFile", { ...payload }, PythonProcessingTimeoutMs);

        if (!response.success || response.data !== true) {
            await Logger.Error("PrepareDatasetHistoryDownload Python Error", new Error(response.message), UserId);
            return "Could not prepare the dataset history for download. Please try again.";
        }

        // Sends the one workbook directly, or all chunks as a zip
        const excelFiles = fs.readdirSync(folderPath).filter((file) => file.toLowerCase().endsWith(".xlsx"));

        if (excelFiles.length === 0) {
            return "Could not prepare the dataset history for download. Please try again.";
        }

        if (excelFiles.length === 1) {
            return {
                isArchive: false,
                filePath: path.join(folderPath, excelFiles[0]),
                fileName: `${baseFileName}.xlsx`
            };
        }

        return {
            isArchive: true,
            folderPath,
            fileName: `${baseFileName}.zip`
        };
    }
}
