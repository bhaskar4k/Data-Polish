import fs from "fs";
import { ConnectionPool } from "../data-access-layer/database";
import { FileUploadStatus } from "../enum/FileUploadStatus";
import { DatasetDetailRow, DatasetRawDownloadPlan } from "../entity/DatasetEntity";
import { BuildRawFilePath, SanitizeDownloadBaseName } from "../util/DatasetUtil";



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
}
