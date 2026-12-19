import { ResultSetHeader } from "mysql2";
import { ConnectionPool } from "../data-access-layer/database";
import { DatasetProcessingPayload, QueueStatus, VersionRowCountRow } from "../entity/ProcessingEntity";
import { DuplicateHandlingQueuePayload, MissingValueHandlingQueuePayload } from "../entity/DataCleaningEntity";
import { DatasetRowForProcessing, DatafileMetadata, ColumnLookupRow } from "../entity/DatasetEntity";
import { DatasetProcessingStatus } from "../enum/DatasetProcessingStatus";
import { DatasetActionType } from "../enum/DatasetActionType";
import { DropdownTypeMaster, DuplicateHandlingStrategy } from "../enum/DropdownEnum";
import { Status, TrueFalse } from "../enum/CommonEnum";
import { RunPython } from "../python-manager/PythonManager";
import { BuildRawFilePath, BuildIngestVersionedFilePath, GenerateDatasetVersionLabel } from "../util/DatasetUtil";
import { SafeGetFileSize } from "../util/FileUtil";
import { Logger } from "../log/Logger";
import { DatasetBusiness } from "./DatasetBusiness";
import { CommonBusiness } from "./CommonBusiness";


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


    /* Marks the dataset version as PROCESSING and adds a history row with DatasetHistoryMessage in one transaction. */
    static async MarkDatasetProcessingStarted(DatasetId: number, DatasetVersionId: number, DatasetHistoryMessage: string): Promise<void> {
        const pool = await ConnectionPool;
        const connection = await pool.getConnection();

        try {
            await Logger.Info(`MarkDatasetProcessingStarted: marking dataset ${DatasetId} version row ${DatasetVersionId} as PROCESSING.`);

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
                DatasetHistoryMessage
            );

            await connection.commit();

            await Logger.Info(`MarkDatasetProcessingStarted: dataset ${DatasetId} version row ${DatasetVersionId} marked as PROCESSING.`);
        } catch (error) {
            try { await connection.rollback(); } catch { /* ignore */ }
            await Logger.Error(`MarkDatasetProcessingStarted: failed for dataset ${DatasetId} version row ${DatasetVersionId}.`, error);
            throw error;
        } finally {
            connection.release();
        }
    }


    /* Marks the dataset version as FAILED and adds a history row with DatasetHistoryMessage in one transaction.
    With DeleteVersion, deletes the version row and its T_COLUMN rows instead of marking it FAILED. */
    static async MarkDatasetProcessingFailed(DatasetId: number, DatasetVersionId: number, DatasetHistoryMessage: string, DeleteVersion: boolean = false): Promise<void> {
        const pool = await ConnectionPool;
        const connection = await pool.getConnection();

        try {
            await Logger.Info(`MarkDatasetProcessingFailed: ${DeleteVersion ? "deleting" : "marking as FAILED"} dataset ${DatasetId} version row ${DatasetVersionId}.`);

            await connection.beginTransaction();

            if (DeleteVersion) {
                // Deletes any columns saved for the failed version, then the version row itself
                await connection.execute(
                    `DELETE FROM T_COLUMN WHERE dataset_id = ? AND dataset_version_id = ?`,
                    [DatasetId, DatasetVersionId]
                );

                await connection.execute(
                    `DELETE FROM T_DATASET_VERSION WHERE id = ? AND dataset_id = ?`,
                    [DatasetVersionId, DatasetId]
                );
            } else {
                await connection.execute(
                    `UPDATE T_DATASET_VERSION
                     SET processing_status = ?,
                         processing_completed_on = NOW(3),
                         processing_time = TIMESTAMPDIFF(MICROSECOND, processing_initiated_on, NOW(3)) DIV 1000
                     WHERE id = ?`,
                    [DatasetProcessingStatus.FAILED, DatasetVersionId]
                );
            }

            await DatasetBusiness.InsertIntoDatasetHistory(
                connection,
                DatasetId,
                DatasetActionType.DATASET_PROCESSING_FAILED,
                DatasetHistoryMessage
            );

            await connection.commit();

            await Logger.Info(`MarkDatasetProcessingFailed: dataset ${DatasetId} version row ${DatasetVersionId} ${DeleteVersion ? "deleted" : "marked as FAILED"}.`);
        } catch (error) {
            try { await connection.rollback(); } catch { /* ignore */ }
            await Logger.Error(`MarkDatasetProcessingFailed: failed for dataset ${DatasetId} version row ${DatasetVersionId}.`, error);
            throw error;
        } finally {
            connection.release();
        }
    }


    /* Saves the columns and row count, marks the dataset version PROCESSED, adds the parquet size
    to the user's used storage and adds a history row with DatasetHistoryMessage, all in one transaction. */
    static async PersistDatasetProcessingMetadata(
        DatasetId: number,
        DatasetVersionId: number,
        UserId: number,
        IngestedFileSize: number | null,
        Metadata: DatafileMetadata,
        DatasetHistoryMessage: string
    ): Promise<void> {
        const pool = await ConnectionPool;
        const connection = await pool.getConnection();

        try {
            await Logger.Info(
                `PersistDatasetProcessingMetadata: saving ${Metadata.columnInfo.length} columns and ${Metadata.rowCount} rows for dataset ${DatasetId} version row ${DatasetVersionId}.`,
                UserId
            );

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

            // Marks the dataset version PROCESSED with its file size (null if unknown), row and column counts and timings
            await connection.execute(
                `UPDATE T_DATASET_VERSION
                 SET filesize = ?,
                     row_count = ?,
                     is_processed = ?,
                     processing_status = ?,
                     processing_completed_on = NOW(3),
                     processing_time = TIMESTAMPDIFF(MICROSECOND, processing_initiated_on, NOW(3)) DIV 1000
                 WHERE id = ?`,
                [IngestedFileSize, Metadata.rowCount, TrueFalse.True, DatasetProcessingStatus.PROCESSED, DatasetVersionId]
            );

            // Adds the parquet size to the user's used storage (skipped if the size is unknown or 0)
            if (IngestedFileSize !== null && IngestedFileSize > 0) {
                const [quotaResult] = await connection.execute<ResultSetHeader>(
                    `UPDATE T_USER_STORAGE
                     SET used_storage = used_storage + ?
                     WHERE user_id = ?`,
                    [IngestedFileSize, UserId]
                );

                // Missing quota row: stops here so the catch below logs it and rolls back
                if (quotaResult.affectedRows === 0) {
                    throw new Error(`User ${UserId} has no T_USER_STORAGE row; ingested size could not be added to used_storage.`);
                }
            }

            await DatasetBusiness.InsertIntoDatasetHistory(
                connection,
                DatasetId,
                DatasetActionType.DATASET_PROCESSING_COMPLETED,
                DatasetHistoryMessage
            );

            await connection.commit();

            await Logger.Info(`PersistDatasetProcessingMetadata: dataset ${DatasetId} version row ${DatasetVersionId} marked as PROCESSED.`, UserId);
        } catch (error) {
            await connection.rollback();
            await Logger.Error(`PersistDatasetProcessingMetadata: failed for dataset ${DatasetId} version row ${DatasetVersionId}.`, error, UserId);
            throw error;
        } finally {
            connection.release();
        }
    }


    /* Processes version 1 of a dataset: reads its metadata, converts it to parquet and saves the results.
    On any error the version is marked FAILED. */
    static async ProcessDataset(Payload: DatasetProcessingPayload): Promise<void> {
        let DatasetId = Number(Payload?.datasetId);
        let datasetVersionId: number | null = null;
        let userId: number | null = null;

        try {
            await Logger.Info(`ProcessDataset: started for dataset ${DatasetId}.`);

            if (!Number.isFinite(DatasetId) || DatasetId <= 0) {
                await Logger.Error(`Invalid dataset id ${DatasetId} passed to ProcessDataset.`);
                return;
            }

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
            userId = Number(dataset.created_by);

            // Loads version 1 of the dataset, which the upload creates
            const datasetVersion = await CommonBusiness.ResolveDatasetVersionOwnership(DatasetId, 1, userId, Status.Active);

            if (typeof datasetVersion === "string") {
                await Logger.Error(`Dataset ${DatasetId} version 1 can't be processed: ${datasetVersion}`, undefined, userId);
                return;
            }

            datasetVersionId = Number(datasetVersion.id);

            await ProcessingBusiness.MarkDatasetProcessingStarted(DatasetId, datasetVersionId, "Processing has been started.");

            const sourcePath = BuildRawFilePath(dataset.dataset_uid, dataset.extension);
            const targetPath = BuildIngestVersionedFilePath(dataset.dataset_uid, 1);

            await Logger.Info(`ProcessDataset: reading metadata of dataset ${DatasetId} from ${sourcePath}.`, userId);

            // Reads column metadata from the raw file
            const metadataResponse = await RunPython<DatafileMetadata>(
                "GetFileMetadata",
                { FilePath: sourcePath },
                ProcessingTimeoutMs
            );

            if (!metadataResponse.success || metadataResponse.data === null || metadataResponse.data === undefined) {
                throw new Error(`Python returned error (GetFileMetadata): ${metadataResponse.message}`);
            }

            await Logger.Info(
                `ProcessDataset: metadata read for dataset ${DatasetId} (${metadataResponse.data.rowCount} rows, ${metadataResponse.data.columnInfo.length} columns). Converting to ${targetPath}.`,
                userId
            );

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

            await Logger.Info(`ProcessDataset: dataset ${DatasetId} converted to parquet (${ingestedFileSize ?? "unknown"} bytes).`, userId);

            await ProcessingBusiness.PersistDatasetProcessingMetadata(
                DatasetId,
                datasetVersionId,
                userId,
                ingestedFileSize,
                metadataResponse.data,
                "Dataset has been processed."
            );

            await Logger.Info(
                `Dataset ${DatasetId} processed (${metadataResponse.data.rowCount} rows, ${metadataResponse.data.columnInfo.length} columns, parquet at ${targetPath}).`,
                userId
            );
        } catch (error) {
            // Marks the version FAILED only if it was found
            if (datasetVersionId !== null) {
                await ProcessingBusiness.MarkDatasetProcessingFailed(DatasetId, datasetVersionId, "Processing has been failed.");
            }
            await Logger.Error(`Dataset ${DatasetId} processing failed.`, error, userId);
        }
    }


    /* Processes a column rename: writes the source version's parquet with the column renamed
    to the new version's path, reads its metadata and saves the results.
    On any error the new version is marked FAILED. */
    static async ProcessColumnRenaming(Payload: DatasetProcessingPayload): Promise<void> {
        const DatasetId = Number(Payload?.datasetId);
        const DatasetVersion = Number(Payload?.datasetVersion);
        const SourceDatasetVersion = Number(Payload?.sourceDatasetVersion);
        const ColumnId = Number(Payload?.columnId);
        const NewColumnName = String(Payload?.newColumnName ?? "");
        let datasetVersionId: number | null = null;
        let userId: number | null = null;
        let versionLabel = "";
        // Describes the rename in history messages; uses the column id until its name is read
        let renameDetail = `Renaming column ID ${ColumnId} to [${NewColumnName}]`;

        try {
            await Logger.Info(`ProcessColumnRenaming: started for dataset ${DatasetId} version ${DatasetVersion}.`);

            if (!Number.isFinite(DatasetId) || DatasetId <= 0 || !Number.isInteger(DatasetVersion) || DatasetVersion <= 0) {
                await Logger.Error(`Invalid dataset id ${DatasetId} or version ${DatasetVersion} passed to ProcessColumnRenaming.`);
                return;
            }

            const pool = await ConnectionPool;

            // Loads the dataset row
            const [rows] = await pool.query<DatasetRowForProcessing[]>(
                `SELECT id, dataset_uid, extension, created_by FROM T_DATASET WHERE id = ? LIMIT 1`,
                [DatasetId]
            );

            if (rows.length === 0) {
                await Logger.Error(`Dataset ${DatasetId} not found while renaming a column.`);
                return;
            }

            const dataset = rows[0];
            userId = Number(dataset.created_by);

            // Loads the new version, which UpdateColumnName created
            const datasetVersion = await CommonBusiness.ResolveDatasetVersionOwnership(DatasetId, DatasetVersion, userId, Status.Active);

            if (typeof datasetVersion === "string") {
                await Logger.Error(`Dataset ${DatasetId} version ${DatasetVersion} can't be renamed: ${datasetVersion}`, undefined, userId);
                return;
            }

            datasetVersionId = Number(datasetVersion.id);
            versionLabel = GenerateDatasetVersionLabel(DatasetVersion);

            // Loads the source version the rename is based on
            const sourceVersion = await CommonBusiness.ResolveDatasetVersionOwnership(DatasetId, SourceDatasetVersion, userId, Status.Active);

            if (typeof sourceVersion === "string") {
                throw new Error(`Source version ${SourceDatasetVersion} of dataset ${DatasetId}: ${sourceVersion}`);
            }

            // Reads the column's current name in the source version
            const [columnLookup] = await pool.query<ColumnLookupRow[]>(
                `SELECT column_name FROM T_COLUMN WHERE id = ? AND dataset_id = ? AND dataset_version_id = ? LIMIT 1`,
                [ColumnId, DatasetId, sourceVersion.id]
            );

            if (columnLookup.length === 0) {
                throw new Error(`Column ${ColumnId} not found in version ${SourceDatasetVersion} of dataset ${DatasetId}.`);
            }

            const oldName = columnLookup[0].column_name;
            renameDetail = `Renaming column [${oldName}] to [${NewColumnName}]`;

            await ProcessingBusiness.MarkDatasetProcessingStarted(
                DatasetId,
                datasetVersionId,
                `${renameDetail} in ${versionLabel} (from ${GenerateDatasetVersionLabel(SourceDatasetVersion)}) has started.`
            );
            const sourcePath = BuildIngestVersionedFilePath(dataset.dataset_uid, SourceDatasetVersion);
            const targetPath = BuildIngestVersionedFilePath(dataset.dataset_uid, DatasetVersion);

            await Logger.Info(`ProcessColumnRenaming: renaming column [${oldName}] to [${NewColumnName}] from ${sourcePath} into ${targetPath}.`, userId);

            // Renames the column and saves the result as the new version's parquet
            const renameResponse = await RunPython<boolean>(
                "RenameColumnInParquet",
                { FilePath: sourcePath, OldName: oldName, NewName: NewColumnName, SaveFilePath: targetPath },
                ProcessingTimeoutMs
            );

            if (!renameResponse.success) {
                throw new Error(`Python returned error (RenameColumnInParquet): ${renameResponse.message}`);
            }

            // Reads column metadata from the new parquet
            const metadataResponse = await RunPython<DatafileMetadata>(
                "GetFileMetadata",
                { FilePath: targetPath },
                ProcessingTimeoutMs
            );

            if (!metadataResponse.success || metadataResponse.data === null || metadataResponse.data === undefined) {
                throw new Error(`Python returned error (GetFileMetadata): ${metadataResponse.message}`);
            }

            // Reads the parquet size (null skips the quota update)
            const ingestedFileSize = await SafeGetFileSize(targetPath, `Dataset ${DatasetId} version ${DatasetVersion} parquet`);

            await Logger.Info(
                `ProcessColumnRenaming: metadata read for dataset ${DatasetId} version ${DatasetVersion} (${metadataResponse.data.rowCount} rows, ${metadataResponse.data.columnInfo.length} columns, ${ingestedFileSize ?? "unknown"} bytes).`,
                userId
            );

            await ProcessingBusiness.PersistDatasetProcessingMetadata(
                DatasetId,
                datasetVersionId,
                userId,
                ingestedFileSize,
                metadataResponse.data,
                `Renamed column [${oldName}] to [${NewColumnName}] as ${versionLabel}.`
            );

            await Logger.Info(
                `Dataset ${DatasetId} version ${DatasetVersion} processed with column [${oldName}] renamed to [${NewColumnName}] (parquet at ${targetPath}).`,
                userId
            );
        } catch (error) {
            // Deletes the temporary version and its columns, only if it was found
            if (datasetVersionId !== null) {
                await ProcessingBusiness.MarkDatasetProcessingFailed(
                    DatasetId,
                    datasetVersionId,
                    `${renameDetail} in ${versionLabel} has failed. Deleting temporarily created ${versionLabel}.`,
                    true
                );
            }
            await Logger.Error(`Dataset ${DatasetId} version ${DatasetVersion} column renaming failed.`, error, userId);
        }
    }


    /* Processes a column delete: writes the source version's parquet without the column
    to the new version's path, reads its metadata and saves the results.
    On any error the new version is marked FAILED. */
    static async ProcessColumnDeletion(Payload: DatasetProcessingPayload): Promise<void> {
        const DatasetId = Number(Payload?.datasetId);
        const DatasetVersion = Number(Payload?.datasetVersion);
        const SourceDatasetVersion = Number(Payload?.sourceDatasetVersion);
        const ColumnId = Number(Payload?.columnId);
        let datasetVersionId: number | null = null;
        let userId: number | null = null;
        let versionLabel = "";
        // Describes the delete in history messages; uses the column id until its name is read
        let deleteDetail = `Deleting column ID ${ColumnId}`;

        try {
            await Logger.Info(`ProcessColumnDeletion: started for dataset ${DatasetId} version ${DatasetVersion}.`);

            if (!Number.isFinite(DatasetId) || DatasetId <= 0 || !Number.isInteger(DatasetVersion) || DatasetVersion <= 0) {
                await Logger.Error(`Invalid dataset id ${DatasetId} or version ${DatasetVersion} passed to ProcessColumnDeletion.`);
                return;
            }

            const pool = await ConnectionPool;

            // Loads the dataset row
            const [rows] = await pool.query<DatasetRowForProcessing[]>(
                `SELECT id, dataset_uid, extension, created_by FROM T_DATASET WHERE id = ? LIMIT 1`,
                [DatasetId]
            );

            if (rows.length === 0) {
                await Logger.Error(`Dataset ${DatasetId} not found while deleting a column.`);
                return;
            }

            const dataset = rows[0];
            userId = Number(dataset.created_by);

            // Loads the new version, which DeleteColumn created
            const datasetVersion = await CommonBusiness.ResolveDatasetVersionOwnership(DatasetId, DatasetVersion, userId, Status.Active);

            if (typeof datasetVersion === "string") {
                await Logger.Error(`Dataset ${DatasetId} version ${DatasetVersion} can't have a column deleted: ${datasetVersion}`, undefined, userId);
                return;
            }

            datasetVersionId = Number(datasetVersion.id);
            versionLabel = GenerateDatasetVersionLabel(DatasetVersion);

            // Loads the source version the delete is based on
            const sourceVersion = await CommonBusiness.ResolveDatasetVersionOwnership(DatasetId, SourceDatasetVersion, userId, Status.Active);

            if (typeof sourceVersion === "string") {
                throw new Error(`Source version ${SourceDatasetVersion} of dataset ${DatasetId}: ${sourceVersion}`);
            }

            // Reads the column's name in the source version
            const [columnLookup] = await pool.query<ColumnLookupRow[]>(
                `SELECT column_name FROM T_COLUMN WHERE id = ? AND dataset_id = ? AND dataset_version_id = ? LIMIT 1`,
                [ColumnId, DatasetId, sourceVersion.id]
            );

            if (columnLookup.length === 0) {
                throw new Error(`Column ${ColumnId} not found in version ${SourceDatasetVersion} of dataset ${DatasetId}.`);
            }

            const columnName = columnLookup[0].column_name;
            deleteDetail = `Deleting column [${columnName}]`;

            await ProcessingBusiness.MarkDatasetProcessingStarted(
                DatasetId,
                datasetVersionId,
                `${deleteDetail} in ${versionLabel} (from ${GenerateDatasetVersionLabel(SourceDatasetVersion)}) has started.`
            );

            const sourcePath = BuildIngestVersionedFilePath(dataset.dataset_uid, SourceDatasetVersion);
            const targetPath = BuildIngestVersionedFilePath(dataset.dataset_uid, DatasetVersion);

            await Logger.Info(`ProcessColumnDeletion: deleting column [${columnName}] from ${sourcePath} into ${targetPath}.`, userId);

            // Drops the column and saves the result as the new version's parquet
            const deleteResponse = await RunPython<boolean>(
                "DeleteColumnFromParquet",
                { FilePath: sourcePath, ColumnName: columnName, SaveFilePath: targetPath },
                ProcessingTimeoutMs
            );

            if (!deleteResponse.success) {
                throw new Error(`Python returned error (DeleteColumnFromParquet): ${deleteResponse.message}`);
            }

            // Reads column metadata from the new parquet
            const metadataResponse = await RunPython<DatafileMetadata>(
                "GetFileMetadata",
                { FilePath: targetPath },
                ProcessingTimeoutMs
            );

            if (!metadataResponse.success || metadataResponse.data === null || metadataResponse.data === undefined) {
                throw new Error(`Python returned error (GetFileMetadata): ${metadataResponse.message}`);
            }

            // Reads the parquet size (null skips the quota update)
            const ingestedFileSize = await SafeGetFileSize(targetPath, `Dataset ${DatasetId} version ${DatasetVersion} parquet`);

            await Logger.Info(
                `ProcessColumnDeletion: metadata read for dataset ${DatasetId} version ${DatasetVersion} (${metadataResponse.data.rowCount} rows, ${metadataResponse.data.columnInfo.length} columns, ${ingestedFileSize ?? "unknown"} bytes).`,
                userId
            );

            await ProcessingBusiness.PersistDatasetProcessingMetadata(
                DatasetId,
                datasetVersionId,
                userId,
                ingestedFileSize,
                metadataResponse.data,
                `Deleted column [${columnName}] as ${versionLabel}.`
            );

            await Logger.Info(
                `Dataset ${DatasetId} version ${DatasetVersion} processed with column [${columnName}] deleted (parquet at ${targetPath}).`,
                userId
            );
        } catch (error) {
            // Deletes the temporary version and its columns, only if it was found
            if (datasetVersionId !== null) {
                await ProcessingBusiness.MarkDatasetProcessingFailed(
                    DatasetId,
                    datasetVersionId,
                    `${deleteDetail} in ${versionLabel} has failed. Deleting temporarily created ${versionLabel}.`,
                    true
                );
            }
            await Logger.Error(`Dataset ${DatasetId} version ${DatasetVersion} column deletion failed.`, error, userId);
        }
    }


    /* Processes a missing-value handling: writes the source version's parquet with the column's missing values filled
    to the new version's path, reads its metadata and saves the results.
    On any error the new version is deleted. */
    static async ProcessMissingValueHandling(Payload: MissingValueHandlingQueuePayload): Promise<void> {
        const DatasetId = Number(Payload?.datasetId);
        const DatasetVersion = Number(Payload?.datasetVersion);
        const SourceDatasetVersion = Number(Payload?.sourceDatasetVersion);
        const ColumnId = Number(Payload?.columnId);
        const StrategyEnum = String(Payload?.strategyEnum ?? "");
        const ConstantValue = Payload?.constantValue ?? null;
        let datasetVersionId: number | null = null;
        let userId: number | null = null;
        let versionLabel = "";
        // Describes the cleaning in history messages; uses the column id and strategy enum until their names are read
        let fillDetail = `Filling missing values of column ID ${ColumnId} with [${StrategyEnum}]`;

        try {
            await Logger.Info(`ProcessMissingValueHandling: started for dataset ${DatasetId} version ${DatasetVersion}.`);

            if (!Number.isFinite(DatasetId) || DatasetId <= 0 || !Number.isInteger(DatasetVersion) || DatasetVersion <= 0) {
                await Logger.Error(`Invalid dataset id ${DatasetId} or version ${DatasetVersion} passed to ProcessMissingValueHandling.`);
                return;
            }

            const pool = await ConnectionPool;

            // Loads the dataset row
            const [rows] = await pool.query<DatasetRowForProcessing[]>(
                `SELECT id, dataset_uid, extension, created_by FROM T_DATASET WHERE id = ? LIMIT 1`,
                [DatasetId]
            );

            if (rows.length === 0) {
                await Logger.Error(`Dataset ${DatasetId} not found while handling missing values.`);
                return;
            }

            const dataset = rows[0];
            userId = Number(dataset.created_by);

            // Loads the new version, which DoHandleMissingValue created
            const datasetVersion = await CommonBusiness.ResolveDatasetVersionOwnership(DatasetId, DatasetVersion, userId, Status.Active);

            if (typeof datasetVersion === "string") {
                await Logger.Error(`Dataset ${DatasetId} version ${DatasetVersion} can't have missing values handled: ${datasetVersion}`, undefined, userId);
                return;
            }

            datasetVersionId = Number(datasetVersion.id);
            versionLabel = GenerateDatasetVersionLabel(DatasetVersion);

            // Loads the source version the cleaning is based on
            const sourceVersion = await CommonBusiness.ResolveDatasetVersionOwnership(DatasetId, SourceDatasetVersion, userId, Status.Active);

            if (typeof sourceVersion === "string") {
                throw new Error(`Source version ${SourceDatasetVersion} of dataset ${DatasetId}: ${sourceVersion}`);
            }

            // Reads the column's name in the source version
            const [columnLookup] = await pool.query<ColumnLookupRow[]>(
                `SELECT column_name FROM T_COLUMN WHERE id = ? AND dataset_id = ? AND dataset_version_id = ? LIMIT 1`,
                [ColumnId, DatasetId, sourceVersion.id]
            );

            if (columnLookup.length === 0) {
                throw new Error(`Column ${ColumnId} not found in version ${SourceDatasetVersion} of dataset ${DatasetId}.`);
            }

            const columnName = columnLookup[0].column_name;
            const sourceLabel = GenerateDatasetVersionLabel(SourceDatasetVersion);

            // Reads the strategy's display name; falls back to its enum
            const strategies = await CommonBusiness.GetDropdownList(DropdownTypeMaster.MissingValueReplacement);
            const strategyName = strategies.find((Strategy) => Strategy.id === StrategyEnum)?.text ?? StrategyEnum;
            const constantDetail = ConstantValue !== null ? ` (value: "${ConstantValue}")` : "";
            const strategyDetail = `[${strategyName}]${constantDetail}`;
            fillDetail = `Filling missing values of column [${columnName}] with ${strategyDetail}`;

            await ProcessingBusiness.MarkDatasetProcessingStarted(
                DatasetId,
                datasetVersionId,
                `${fillDetail} in ${versionLabel} (from ${sourceLabel}) has started.`
            );

            const sourcePath = BuildIngestVersionedFilePath(dataset.dataset_uid, SourceDatasetVersion);
            const targetPath = BuildIngestVersionedFilePath(dataset.dataset_uid, DatasetVersion);

            await Logger.Info(`ProcessMissingValueHandling: filling column [${columnName}] with ${StrategyEnum} from ${sourcePath} into ${targetPath}.`, userId);

            // Fills the column's missing values and saves the result as the new version's parquet
            const handleResponse = await RunPython<boolean>(
                "HandleMissingValue",
                { FilePath: sourcePath, ColumnName: columnName, ReplacementStrategy: StrategyEnum, SaveFilePath: targetPath, ConstantValue },
                ProcessingTimeoutMs
            );

            if (!handleResponse.success) {
                throw new Error(`Python returned error (HandleMissingValue): ${handleResponse.message}`);
            }

            // Reads column metadata from the new parquet
            const metadataResponse = await RunPython<DatafileMetadata>(
                "GetFileMetadata",
                { FilePath: targetPath },
                ProcessingTimeoutMs
            );

            if (!metadataResponse.success || metadataResponse.data === null || metadataResponse.data === undefined) {
                throw new Error(`Python returned error (GetFileMetadata): ${metadataResponse.message}`);
            }

            // Reads the parquet size (null skips the quota update)
            const ingestedFileSize = await SafeGetFileSize(targetPath, `Dataset ${DatasetId} version ${DatasetVersion} parquet`);

            await Logger.Info(
                `ProcessMissingValueHandling: metadata read for dataset ${DatasetId} version ${DatasetVersion} (${metadataResponse.data.rowCount} rows, ${metadataResponse.data.columnInfo.length} columns, ${ingestedFileSize ?? "unknown"} bytes).`,
                userId
            );

            await ProcessingBusiness.PersistDatasetProcessingMetadata(
                DatasetId,
                datasetVersionId,
                userId,
                ingestedFileSize,
                metadataResponse.data,
                `Filled missing values of column [${columnName}] with ${strategyDetail} as ${versionLabel} (from ${sourceLabel}).`
            );

            await Logger.Info(
                `Dataset ${DatasetId} version ${DatasetVersion} processed with missing values of column [${columnName}] handled by ${StrategyEnum} (parquet at ${targetPath}).`,
                userId
            );
        } catch (error) {
            // Deletes the temporary version and its columns, only if it was found
            if (datasetVersionId !== null) {
                await ProcessingBusiness.MarkDatasetProcessingFailed(
                    DatasetId,
                    datasetVersionId,
                    `${fillDetail} in ${versionLabel} has failed. Deleting temporarily created ${versionLabel}.`,
                    true
                );
            }
            await Logger.Error(`Dataset ${DatasetId} version ${DatasetVersion} missing value handling failed.`, error, userId);
        }
    }


    /* Processes a duplicate handling: writes the source version's parquet with the duplicates handled by the chosen strategy
    to the new version's path, reads its metadata and saves the results.
    On any error the new version is deleted. */
    static async ProcessDuplicateHandling(Payload: DuplicateHandlingQueuePayload): Promise<void> {
        const DatasetId = Number(Payload?.datasetId);
        const DatasetVersion = Number(Payload?.datasetVersion);
        const SourceDatasetVersion = Number(Payload?.sourceDatasetVersion);
        const StrategyEnum = String(Payload?.strategyEnum ?? "");
        const KeyColumns = Array.isArray(Payload?.keyColumns) ? Payload.keyColumns.map(String) : [];
        const OrderByColumn = Payload?.orderByColumn ?? null;
        const KeepOrderEnum = Payload?.keepOrderEnum ?? null;
        const IgnoreCase = Payload?.ignoreCase === true;
        const TrimSpaces = Payload?.trimSpaces === true;
        const IsFlagOnly = StrategyEnum === DuplicateHandlingStrategy.FlagOnly;
        const MatchedOn = KeyColumns.length > 0 ? `on [${KeyColumns.join(", ")}]` : "on all columns";
        let datasetVersionId: number | null = null;
        let userId: number | null = null;
        let versionLabel = "";
        // Describes the job in history messages; uses the strategy enum until its name is read
        let handleDetail = `${IsFlagOnly ? "Flagging" : "Removing"} duplicates ${MatchedOn} with [${StrategyEnum}]`;

        try {
            await Logger.Info(`ProcessDuplicateHandling: started for dataset ${DatasetId} version ${DatasetVersion}.`);

            if (!Number.isFinite(DatasetId) || DatasetId <= 0 || !Number.isInteger(DatasetVersion) || DatasetVersion <= 0) {
                await Logger.Error(`Invalid dataset id ${DatasetId} or version ${DatasetVersion} passed to ProcessDuplicateHandling.`);
                return;
            }

            const pool = await ConnectionPool;

            // Loads the dataset row
            const [rows] = await pool.query<DatasetRowForProcessing[]>(
                `SELECT id, dataset_uid, extension, created_by FROM T_DATASET WHERE id = ? LIMIT 1`,
                [DatasetId]
            );

            if (rows.length === 0) {
                await Logger.Error(`Dataset ${DatasetId} not found while handling duplicates.`);
                return;
            }

            const dataset = rows[0];
            userId = Number(dataset.created_by);

            // Loads the new version, which DoHandleDuplicates created
            const datasetVersion = await CommonBusiness.ResolveDatasetVersionOwnership(DatasetId, DatasetVersion, userId, Status.Active);

            if (typeof datasetVersion === "string") {
                await Logger.Error(`Dataset ${DatasetId} version ${DatasetVersion} can't have duplicates handled: ${datasetVersion}`, undefined, userId);
                return;
            }

            datasetVersionId = Number(datasetVersion.id);
            versionLabel = GenerateDatasetVersionLabel(DatasetVersion);

            // Loads the source version the cleaning is based on
            const sourceVersion = await CommonBusiness.ResolveDatasetVersionOwnership(DatasetId, SourceDatasetVersion, userId, Status.Active);

            if (typeof sourceVersion === "string") {
                throw new Error(`Source version ${SourceDatasetVersion} of dataset ${DatasetId}: ${sourceVersion}`);
            }

            // Reads the source version's row count, to tell how many rows were removed
            const [rowCountRows] = await pool.query<VersionRowCountRow[]>(
                `SELECT row_count FROM T_DATASET_VERSION WHERE id = ? LIMIT 1`,
                [sourceVersion.id]
            );
            const sourceRowCount = rowCountRows.length > 0 && rowCountRows[0].row_count !== null ? Number(rowCountRows[0].row_count) : null;

            const sourceLabel = GenerateDatasetVersionLabel(SourceDatasetVersion);

            // Reads the strategy's and keep order's display names; falls back to their enums
            const strategies = await CommonBusiness.GetDropdownList(DropdownTypeMaster.DuplicateHandling);
            const strategyName = strategies.find((Strategy) => Strategy.id === StrategyEnum)?.text ?? StrategyEnum;

            let keepDetail = "";
            if (StrategyEnum === DuplicateHandlingStrategy.KeepByColumn) {
                const keepOrders = await CommonBusiness.GetDropdownList(DropdownTypeMaster.DuplicateKeepOrder);
                const keepOrderName = keepOrders.find((KeepOrder) => KeepOrder.id === KeepOrderEnum)?.text ?? KeepOrderEnum;
                keepDetail = ` by [${OrderByColumn}] (${keepOrderName})`;
            }

            const options = [IgnoreCase ? "ignoring case" : "", TrimSpaces ? "trimming spaces" : ""].filter(Boolean).join(", ");
            const strategyDetail = `[${strategyName}]${keepDetail}${options ? ` (${options})` : ""}`;
            handleDetail = `${IsFlagOnly ? "Flagging" : "Removing"} duplicates ${MatchedOn} with ${strategyDetail}`;

            await ProcessingBusiness.MarkDatasetProcessingStarted(
                DatasetId,
                datasetVersionId,
                `${handleDetail} in ${versionLabel} (from ${sourceLabel}) has started.`
            );

            const sourcePath = BuildIngestVersionedFilePath(dataset.dataset_uid, SourceDatasetVersion);
            const targetPath = BuildIngestVersionedFilePath(dataset.dataset_uid, DatasetVersion);

            await Logger.Info(`ProcessDuplicateHandling: handling duplicates ${MatchedOn} with ${StrategyEnum} from ${sourcePath} into ${targetPath}.`, userId);

            // Handles the duplicates and saves the result as the new version's parquet
            const handleResponse = await RunPython<boolean>(
                "HandleDuplicates",
                {
                    FilePath: sourcePath,
                    SaveFilePath: targetPath,
                    Strategy: StrategyEnum,
                    KeyColumns,
                    OrderByColumn,
                    OrderDirection: KeepOrderEnum,
                    IgnoreCase,
                    TrimSpaces
                },
                ProcessingTimeoutMs
            );

            if (!handleResponse.success) {
                throw new Error(`Python returned error (HandleDuplicates): ${handleResponse.message}`);
            }

            // Reads column metadata from the new parquet
            const metadataResponse = await RunPython<DatafileMetadata>(
                "GetFileMetadata",
                { FilePath: targetPath },
                ProcessingTimeoutMs
            );

            if (!metadataResponse.success || metadataResponse.data === null || metadataResponse.data === undefined) {
                throw new Error(`Python returned error (GetFileMetadata): ${metadataResponse.message}`);
            }

            // Reads the parquet size (null skips the quota update)
            const ingestedFileSize = await SafeGetFileSize(targetPath, `Dataset ${DatasetId} version ${DatasetVersion} parquet`);

            await Logger.Info(
                `ProcessDuplicateHandling: metadata read for dataset ${DatasetId} version ${DatasetVersion} (${metadataResponse.data.rowCount} rows, ${metadataResponse.data.columnInfo.length} columns, ${ingestedFileSize ?? "unknown"} bytes).`,
                userId
            );

            // Says how many rows were removed, or that rows were flagged
            const removedRows = sourceRowCount !== null ? Math.max(0, sourceRowCount - metadataResponse.data.rowCount) : null;
            const doneDetail = IsFlagOnly
                ? `Flagged duplicate rows ${MatchedOn} with ${strategyDetail}`
                : `Removed ${removedRows !== null ? `${removedRows} ` : ""}duplicate row${removedRows === 1 ? "" : "s"} ${MatchedOn} with ${strategyDetail}`;

            await ProcessingBusiness.PersistDatasetProcessingMetadata(
                DatasetId,
                datasetVersionId,
                userId,
                ingestedFileSize,
                metadataResponse.data,
                `${doneDetail} as ${versionLabel} (from ${sourceLabel}).`
            );

            await Logger.Info(
                `Dataset ${DatasetId} version ${DatasetVersion} processed with duplicates ${MatchedOn} handled by ${StrategyEnum} (parquet at ${targetPath}).`,
                userId
            );
        } catch (error) {
            // Deletes the temporary version and its columns, only if it was found
            if (datasetVersionId !== null) {
                await ProcessingBusiness.MarkDatasetProcessingFailed(
                    DatasetId,
                    datasetVersionId,
                    `${handleDetail} in ${versionLabel} has failed. Deleting temporarily created ${versionLabel}.`,
                    true
                );
            }
            await Logger.Error(`Dataset ${DatasetId} version ${DatasetVersion} duplicate handling failed.`, error, userId);
        }
    }
}
