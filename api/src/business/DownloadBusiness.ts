import fs from "fs";
import { ConnectionPool } from "../data-access-layer/database";
import { FileUploadStatus } from "../enum/FileUploadStatus";
import { DatasetDetailRow, DatasetDownloadPlan, DatasetRawDownloadPlan } from "../entity/DatasetEntity";
import { BuildDatasetDownloadFolderPath, BuildIngestVersionedFilePath, BuildRawFilePath, SanitizeDownloadBaseName } from "../util/DatasetUtil";
import { CommonBusiness } from "./CommonBusiness";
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
                DestinationFolderpath: BuildDatasetDownloadFolderPath(UserId, dataset.dataset_uid),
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


    /* Finds the files PrepareDownloadIngestedDataset generated and returns what to send:
    one CSV/Parquet file, or the Excel files to zip. Returns an error message on failure. */
    static async ResolveDownloadIngestedDataset(UserId: number, DatasetUid: string): Promise<DatasetDownloadPlan | string> {
        const datasetIdOrError = await CommonBusiness.ResolveDatasetOwnership(DatasetUid, UserId, Status.Active);
        if (typeof datasetIdOrError === "string") {
            return datasetIdOrError;
        }

        const pool = await ConnectionPool;

        // Reads the dataset's name for the zip name
        const [rows] = await pool.query<DatasetDetailRow[]>(
            `SELECT id, dataset_uid, filename
             FROM T_DATASET
             WHERE id = ?
             LIMIT 1`,
            [datasetIdOrError]
        );

        const dataset = rows[0];

        const destinationFolderPath = BuildDatasetDownloadFolderPath(UserId, DatasetUid);
        const generatedFileName = SanitizeDownloadBaseName(dataset.filename);

        // Lists the generated files
        let entries: string[];
        try {
            entries = (await fs.promises.readdir(destinationFolderPath)).sort();
        } catch {
            return "Download has not been prepared. Please try again.";
        }

        if (entries.length === 0) {
            return "Download has not been prepared. Please try again.";
        }

        // A .csv or .parquet file is sent as is; otherwise the .xlsx files are zipped
        const csvMatch = entries.find((Name) => Name.toLowerCase().endsWith(".csv"));
        const parquetMatch = entries.find((Name) => Name.toLowerCase().endsWith(".parquet"));

        if (csvMatch) {
            return {
                datasetUid: dataset.dataset_uid,
                downloadedFileType: DownloadedFileType.CSV,
                format: "csv",
                files: [csvMatch],
                suggestedDownloadName: csvMatch,
                isArchive: false
            };
        }

        if (parquetMatch) {
            return {
                datasetUid: dataset.dataset_uid,
                downloadedFileType: DownloadedFileType.Parquet,
                format: "parquet",
                files: [parquetMatch],
                suggestedDownloadName: parquetMatch,
                isArchive: false
            };
        }

        return {
            datasetUid: dataset.dataset_uid,
            downloadedFileType: DownloadedFileType.Excel,
            format: "excel",
            files: entries.filter((Name) => Name.toLowerCase().endsWith(".xlsx")),
            suggestedDownloadName: `${generatedFileName}.zip`,
            isArchive: true
        };
    }


    /* Returns the temp folder that holds a dataset's generated download files. */
    static GetIngestedDatasetDownloadFolderPath(UserId: number, DatasetUid: string): string {
        return BuildDatasetDownloadFolderPath(UserId, DatasetUid);
    }
}
