import { ResultSetHeader } from "mysql2";
import { ConnectionPool } from "../data-access-layer/database";
import { QueueStatus } from "../entity/ProcessingEntity";
import { DatasetRowForProcessing, DatafileMetadata, DatasetVersionRow } from "../entity/DatasetEntity";
import { DatasetProcessingStatus } from "../enum/DatasetProcessingStatus";
import { DatasetActionType } from "../enum/DatasetActionType";
import { TrueFalse } from "../enum/CommonEnum";
import { RunPython } from "../python-manager/PythonManager";
import { BuildRawFilePath, BuildIngestVersionedFilePath } from "../util/DatasetUtil";
import { SafeGetFileSize } from "../util/FileUtil";
import { Logger } from "../log/Logger";
import { DatasetBusiness } from "./DatasetBusiness";


const JobStatusUrl = `http://${process.env.JOB_HTTP_HOST || "127.0.0.1"}:${Number(process.env.JOB_HTTP_PORT) || 3100}/${process.env.JOB_STATUS_ENDPOINT || 'queue-status'}`;

const JobStatusTimeoutMs = Number(process.env.JOB_STATUS_TIMEOUT_MS) || 3000;

const ProcessingTimeoutMs = Number(process.env.DATASET_PROCESSING_TIMEOUT_MS) || 30 * 60 * 1000;


export class ProcessingBusiness {
    /* Fetches queue status from the job server over HTTP.
    Returns an empty list if the job server can't be reached. */
    static async GetQueueStatus(): Promise<QueueStatus[]> {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), JobStatusTimeoutMs);

        try {
            const response = await fetch(JobStatusUrl, { signal: controller.signal });

            if (!response.ok) {
                await Logger.Error(`GetQueueStatus: job returned HTTP ${response.status} from ${JobStatusUrl}.`);
                return [];
            }

            const data = await response.json();
            return Array.isArray(data) ? (data as QueueStatus[]) : [];
        } catch (error) {
            await Logger.Error(`GetQueueStatus: could not reach job server at ${JobStatusUrl}.`, error);
            return [];
        } finally {
            clearTimeout(timer);
        }
    }


    /* Marks the dataset version as PROCESSING and adds a history row in one transaction. */
    static async MarkDatasetProcessingStarted(DatasetId: number, DatasetVersionId: number): Promise<void> {
        const pool = await ConnectionPool;
        const connection = await pool.getConnection();

        try {
            await connection.beginTransaction();

            await connection.execute(
                `UPDATE T_DATASET_VERSION
                 SET processing_status = ?, processing_initiated_on = NOW(3)
                 WHERE id = ?`,
                [DatasetProcessingStatus.PROCESSING, DatasetVersionId]
            );

            await DatasetBusiness.InsertIntoDatasetHistory(
                connection,
                DatasetId,
                DatasetActionType.DATASET_PROCESSING_STARTED,
                "Processing has been started."
            );

            await connection.commit();
        } catch (error) {
            try { await connection.rollback(); } catch { /* ignore */ }
            throw error;
        } finally {
            connection.release();
        }
    }


    /* Marks the dataset version as FAILED and adds a history row in one transaction. */
    static async MarkDatasetProcessingFailed(DatasetId: number, DatasetVersionId: number): Promise<void> {
        const pool = await ConnectionPool;
        const connection = await pool.getConnection();

        try {
            await connection.beginTransaction();

            await connection.execute(
                `UPDATE T_DATASET_VERSION
                 SET processing_status = ?,
                     processing_completed_on = NOW(3),
                     processing_time = TIMESTAMPDIFF(MICROSECOND, processing_initiated_on, NOW(3)) DIV 1000
                 WHERE id = ?`,
                [DatasetProcessingStatus.FAILED, DatasetVersionId]
            );

            await DatasetBusiness.InsertIntoDatasetHistory(
                connection,
                DatasetId,
                DatasetActionType.DATASET_PROCESSING_FAILED,
                "Processing has been failed."
            );

            await connection.commit();
        } catch (error) {
            try { await connection.rollback(); } catch { /* ignore */ }
            throw error;
        } finally {
            connection.release();
        }
    }


    /* Saves the columns and row count, marks the dataset version PROCESSED, adds the parquet size
    to the user's used storage and adds a history row, all in one transaction. */
    static async PersistDatasetProcessingMetadata(
        DatasetId: number,
        DatasetVersionId: number,
        UserId: number,
        IngestedFileSize: number | null,
        Metadata: DatafileMetadata
    ): Promise<void> {
        const pool = await ConnectionPool;
        const connection = await pool.getConnection();

        try {
            await connection.beginTransaction();

            // Removes columns from an earlier run so a reprocess doesn't duplicate them
            await connection.execute(
                `DELETE FROM T_COLUMN WHERE dataset_id = ? AND dataset_version_id = ?`,
                [DatasetId, DatasetVersionId]
            );

            // Inserts all columns in one query
            if (Metadata.columnInfo.length > 0) {
                const placeholders = Metadata.columnInfo.map(() => "(?, ?, ?, ?, ?, ?, ?)").join(", ");
                const values: unknown[] = [];

                for (const Column of Metadata.columnInfo) {
                    values.push(
                        DatasetId,
                        DatasetVersionId,
                        Column.name,
                        Column.type,
                        Column.nullable ? TrueFalse.True : TrueFalse.False,
                        Column.uniqueCount,
                        Column.nullValueCount
                    );
                }

                await connection.query(
                    `INSERT INTO T_COLUMN (dataset_id, dataset_version_id, column_name, type, nullable, unique_count, null_value_count) VALUES ${placeholders}`,
                    values
                );
            }

            // Marks the dataset version PROCESSED with its row count and timings
            await connection.execute(
                `UPDATE T_DATASET_VERSION
                 SET row_count = ?,
                     is_processed = ?,
                     processing_status = ?,
                     processing_completed_on = NOW(3),
                     processing_time = TIMESTAMPDIFF(MICROSECOND, processing_initiated_on, NOW(3)) DIV 1000
                 WHERE id = ?`,
                [Metadata.rowCount, TrueFalse.True, DatasetProcessingStatus.PROCESSED, DatasetVersionId]
            );

            // Adds the parquet size to the user's used storage (skipped if the size is unknown or 0)
            if (IngestedFileSize !== null && IngestedFileSize > 0) {
                const [quotaResult] = await connection.execute<ResultSetHeader>(
                    `UPDATE T_USER_STORAGE
                     SET used_storage = used_storage + ?
                     WHERE user_id = ?`,
                    [IngestedFileSize, UserId]
                );

                if (quotaResult.affectedRows === 0) {
                    // Missing quota row: logs it and continues
                    await Logger.Info(
                        `User ${UserId} has no T_USER_STORAGE row; ingested size not added to used_storage.`,
                        String(UserId)
                    );
                }
            }

            await DatasetBusiness.InsertIntoDatasetHistory(
                connection,
                DatasetId,
                DatasetActionType.DATASET_PROCESSING_COMPLETED,
                "Dataset has been processed."
            );

            await connection.commit();
        } catch (error) {
            await connection.rollback();
            throw error;
        } finally {
            connection.release();
        }
    }


    /* Processes version 1 of a dataset: reads its metadata, converts it to parquet and saves the results.
    On any error the version is marked FAILED. */
    static async ProcessDataset(DatasetId: number): Promise<void> {
        let datasetVersionId: number | null = null;

        try {
            const pool = await ConnectionPool;

            // Loads the dataset row
            const [rows] = await pool.query<DatasetRowForProcessing[]>(
                `SELECT id, dataset_uid, extension, created_by FROM T_DATASET WHERE id = ? LIMIT 1`,
                [DatasetId]
            );

            if (rows.length === 0) {
                await Logger.Error(`Dataset ${DatasetId} not found while processing.`);
                return;
            }

            const dataset = rows[0];

            // Loads version 1 of the dataset, which the upload creates
            const [versionRows] = await pool.query<DatasetVersionRow[]>(
                `SELECT id, dataset_id, is_processed, processing_status, processing_completed_on
                 FROM T_DATASET_VERSION
                 WHERE dataset_id = ? AND version = 1
                 LIMIT 1`,
                [DatasetId]
            );

            if (versionRows.length === 0) {
                await Logger.Error(`Dataset ${DatasetId} has no version 1 while processing.`);
                return;
            }

            datasetVersionId = Number(versionRows[0].id);

            await ProcessingBusiness.MarkDatasetProcessingStarted(DatasetId, datasetVersionId);

            const sourcePath = BuildRawFilePath(dataset.dataset_uid, dataset.extension);
            const targetPath = BuildIngestVersionedFilePath(dataset.dataset_uid, 1);

            // Reads column metadata from the raw file
            const metadataResponse = await RunPython<DatafileMetadata>(
                "GetFileMetadata",
                { FilePath: sourcePath },
                ProcessingTimeoutMs
            );

            if (!metadataResponse.success || metadataResponse.data === null || metadataResponse.data === undefined) {
                throw new Error(`Python returned error (GetFileMetadata): ${metadataResponse.message}`);
            }

            // Converts the raw file to parquet
            const conversionResponse = await RunPython<boolean>(
                "ConvertToParquet",
                { SourcePath: sourcePath, TargetPath: targetPath },
                ProcessingTimeoutMs
            );

            if (!conversionResponse.success) {
                throw new Error(`Python returned error (ConvertToParquet): ${conversionResponse.message}`);
            }

            // Reads the parquet size (null skips the quota update)
            const ingestedFileSize = await SafeGetFileSize(targetPath, `Dataset ${DatasetId} ingested parquet`);

            await ProcessingBusiness.PersistDatasetProcessingMetadata(
                DatasetId,
                datasetVersionId,
                Number(dataset.created_by),
                ingestedFileSize,
                metadataResponse.data
            );

            await Logger.Info(
                `Dataset ${DatasetId} processed (${metadataResponse.data.rowCount} rows, ${metadataResponse.data.columnInfo.length} columns, parquet at ${targetPath}).`
            );
        } catch (error) {
            // Marks the version FAILED only if it was found
            if (datasetVersionId !== null) {
                await ProcessingBusiness.MarkDatasetProcessingFailed(DatasetId, datasetVersionId);
            }
            await Logger.Error(`Dataset ${DatasetId} processing failed.`, error);
        }
    }
}
