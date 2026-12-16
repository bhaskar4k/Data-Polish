import fs from "fs";
import { ResultSetHeader, RowDataPacket } from "mysql2";
import { ConnectionPool } from "../data-access-layer/database";
import { FileUploadStatus } from "../enum/FileUploadStatus";
import { DatasetProcessingStatus } from "../enum/DatasetProcessingStatus";
import { DatasetCountRow, DatasetPage, DatasetRow, DatasetVersionRow, DatasetVersionDetail, DatasetVersionDetailRow } from "../entity/DatasetEntity";
import { GetRabbitMqChannel } from "../config/RabbitMqConfig";
import { StatusLabels } from "../enum/FileUploadStatus";
import { DatasetColumnItem, DatasetColumnRow, DatasetDetailItem, DatasetDetailResult, DatasetDetailRow, DatasetOwnerRow, DatasetNameRow, ColumnLookupRow, DatasetPreviewResult, DatasetPreviewColumn, DatasetDownloadPlan, DatasetRawDownloadPlan } from "../entity/DatasetEntity";
import { Status, TrueFalse } from "../enum/CommonEnum";
import { CommonBusiness } from "./CommonBusiness";
import { DownloadedFileType } from "../enum/DownloadedFileType";
import { RunPython } from "../python-manager/PythonManager";
import { BuildDatasetDownloadFolderPath, BuildIngestFilePath, BuildIngestVersionedFilePath, BuildRawFilePath, GenerateDatasetVersionLabel, SanitizeDownloadBaseName } from "../util/DatasetUtil";
import { SafeGetFileSize } from "../util/FileUtil";
import { Logger } from "../log/Logger";
import { DatasetActionType, DatasetProcessingActionType } from "../enum/DatasetActionType";
import { DatasetProcessingPayload } from "../entity/ProcessingEntity";
import { Pool, PoolConnection } from "mysql2/promise";



const PythonProcessingTimeoutMs = Number(process.env.DATASET_PROCESSING_TIMEOUT_MS) || 30 * 60 * 1000;
const AutoDeletionDays = Number(process.env.AUTO_DELETION_TIME_IN_DAYS) || 30;
const SecondsPerDay = 24 * 60 * 60;
const TopNRowDatasetPreview = Math.max(1, Number(process.env.TOP_N_ROW_DATASET_PREVIEW) || 1000);
const DatasetProcessingQueue = process.env.RABBITMQ_DATASET_PROCESSING_QUEUE_NAME || "DATASET_PROCESSING";



/* Builds the WHERE clause for a user's dataset list.
Always filters by owner and active state; Search also matches name, extension and status. */
function BuildWhere(UserId: number, Search: string, IsActive: TrueFalse = TrueFalse.True): { where: string; params: any[] } {
    const clauses: string[] = ["T_DATASET.created_by = ?", "T_DATASET.is_active = ?"];
    const params: any[] = [UserId, IsActive];

    if (!Search) {
        return { where: `WHERE ${clauses.join(" AND ")}`, params };
    }

    // Escapes LIKE wildcards in the search term
    const term = Search.toLowerCase();
    const like = `%${term.replace(/[\\%_]/g, "\\$&")}%`;

    const searchClauses = ["T_DATASET.filename LIKE ?", "T_DATASET.extension LIKE ?", "CONCAT(T_DATASET.filename, T_DATASET.extension) LIKE ?"];
    const searchParams: any[] = [like, like, like];

    // Matches status labels that contain the search term
    const matchedStatuses = Object.entries(StatusLabels)
        .filter(([label]) => label.includes(term))
        .map(([, status]) => status);

    if (matchedStatuses.length > 0) {
        searchClauses.push(`T_DATASET.status IN (${matchedStatuses.map(() => "?").join(", ")})`);
        searchParams.push(...matchedStatuses);
    }

    clauses.push(`(${searchClauses.join(" OR ")})`);
    params.push(...searchParams);

    return { where: `WHERE ${clauses.join(" AND ")}`, params };
}


export class DatasetBusiness {
    /* Adds a T_DATASET_HISTORY row on the caller's connection,
    so it commits or rolls back with the caller's transaction. */
    static async InsertIntoDatasetHistory(connection: PoolConnection, DatasetId: number, ActionType: DatasetActionType, ActionMessage: string): Promise<void> {
        await connection.execute(
            `INSERT INTO T_DATASET_HISTORY (dataset_id, action_type, action_message)
             VALUES (?, ?, ?)`,
            [DatasetId, ActionType, ActionMessage]
        );
    }


    /* Returns the given active version of a dataset from T_DATASET_VERSION, or null if it doesn't exist. */
    static async GetDatasetVersionRow(pool: Pool, DatasetId: number, DatasetVersion: number): Promise<DatasetVersionRow | null> {
        const [versionRows] = await pool.query<DatasetVersionRow[]>(
            `SELECT id, dataset_id, is_processed, processing_status, processing_completed_on
             FROM T_DATASET_VERSION
             WHERE dataset_id = ? AND version = ? AND is_active = ?
             LIMIT 1`,
            [DatasetId, DatasetVersion, TrueFalse.True]
        );

        return versionRows.length === 0 ? null : versionRows[0];
    }


    /* Adds 1 to the dataset's version counter in its own transaction, commits it and returns the new version.
    Creates the counter row on first use, starting from the dataset's highest existing version. */
    static async GetNextDatasetVersion(pool: Pool, DatasetId: number, CreatedBy: number): Promise<number> {
        const connection = await pool.getConnection();
        try {
            await connection.beginTransaction();

            // Locks the dataset row so two requests can't take the same version
            await connection.query(`SELECT id FROM T_DATASET WHERE id = ? FOR UPDATE`, [DatasetId]);

            const [updateResult] = await connection.execute<ResultSetHeader>(
                `UPDATE T_DATASET_VERSION_COUNTER
                 SET version = version + 1, modified_on = NOW(3)
                 WHERE dataset_id = ? AND is_active = ?`,
                [DatasetId, TrueFalse.True]
            );

            // Creates the counter row when the dataset has none yet
            if (updateResult.affectedRows === 0) {
                await connection.execute(
                    `INSERT INTO T_DATASET_VERSION_COUNTER (dataset_id, version, created_by)
                     SELECT ?, COALESCE(MAX(version), 0) + 1, ?
                     FROM T_DATASET_VERSION
                     WHERE dataset_id = ?`,
                    [DatasetId, CreatedBy, DatasetId]
                );
            }

            // Reads back the updated counter
            const [counterRows] = await connection.query<(RowDataPacket & { version: number })[]>(
                `SELECT version FROM T_DATASET_VERSION_COUNTER WHERE dataset_id = ? AND is_active = ? LIMIT 1`,
                [DatasetId, TrueFalse.True]
            );

            await connection.commit();

            return Number(counterRows[0].version);
        } catch (error) {
            try { await connection.rollback(); } catch { /* ignore */ }
            throw error;
        } finally {
            connection.release();
        }
    }


    /* Returns every active version number of a dataset from T_DATASET_VERSION, lowest first.
    Returns an empty array if the dataset has no active version rows. */
    static async GetAllDatasetVersionList(DatasetId: number): Promise<number[]> {
        const pool = await ConnectionPool;

        // Reads all active versions of the dataset
        const [rows] = await pool.query<(RowDataPacket & { version: number })[]>(
            `SELECT version
             FROM T_DATASET_VERSION
             WHERE dataset_id = ? AND is_active = ?
             ORDER BY version`,
            [DatasetId, TrueFalse.True]
        );

        return rows.map((Row) => Number(Row.version));
    }


    /* Returns the latest T_DATASET_VERSION row (highest version) of each given dataset, keyed by dataset id.
    Datasets with no version are not in the map. */
    private static async GetLatestVersionByDatasetId(DatasetIds: number[]): Promise<Map<number, DatasetVersionRow>> {
        const latestVersions = new Map<number, DatasetVersionRow>();

        if (DatasetIds.length === 0) {
            return latestVersions;
        }

        const pool = await ConnectionPool;

        // Reads each dataset's highest version row
        const [versionRows] = await pool.query<DatasetVersionRow[]>(
            `SELECT dataset_id, is_processed, processing_status, processing_completed_on
             FROM T_DATASET_VERSION
             WHERE dataset_id IN (?) AND is_active = ?
               AND (dataset_id, version) IN (
                   SELECT dataset_id, MAX(version)
                   FROM T_DATASET_VERSION
                   WHERE dataset_id IN (?) AND is_active = ?
                   GROUP BY dataset_id
               )
             ORDER BY id DESC`,
            [DatasetIds, TrueFalse.True, DatasetIds, TrueFalse.True]
        );

        // Keeps the first row per dataset in case two rows share the same version
        for (const versionRow of versionRows) {
            const datasetId = Number(versionRow.dataset_id);
            if (!latestVersions.has(datasetId)) {
                latestVersions.set(datasetId, versionRow);
            }
        }

        return latestVersions;
    }


    /* Returns every version of each given dataset, newest first, keyed by dataset id.
    Datasets with no version are not in the map. */
    private static async GetVersionDetailsByDatasetId(DatasetIds: number[]): Promise<Map<number, DatasetVersionDetail[]>> {
        const versionDetails = new Map<number, DatasetVersionDetail[]>();

        if (DatasetIds.length === 0) {
            return versionDetails;
        }

        const pool = await ConnectionPool;

        // Reads all versions with the version number of the row each one supersedes
        const [versionRows] = await pool.query<DatasetVersionDetailRow[]>(
            `SELECT T_DATASET_VERSION.dataset_id, T_DATASET_VERSION.version,
                    PreviousVersion.version AS previous_version,
                    T_DATASET_VERSION.row_count, T_DATASET_VERSION.filesize,
                    T_DATASET_VERSION.is_processed, T_DATASET_VERSION.processing_status,
                    T_DATASET_VERSION.processing_initiated_on, T_DATASET_VERSION.processing_completed_on,
                    T_DATASET_VERSION.processing_time
             FROM T_DATASET_VERSION
             LEFT JOIN T_DATASET_VERSION AS PreviousVersion ON PreviousVersion.id = T_DATASET_VERSION.supersedes_id
             WHERE T_DATASET_VERSION.dataset_id IN (?) AND T_DATASET_VERSION.is_active = ?
             ORDER BY T_DATASET_VERSION.dataset_id, T_DATASET_VERSION.version DESC`,
            [DatasetIds, TrueFalse.True]
        );

        for (const versionRow of versionRows) {
            const datasetId = Number(versionRow.dataset_id);
            const list = versionDetails.get(datasetId) ?? [];

            list.push({
                version: Number(versionRow.version),
                versionLabel: GenerateDatasetVersionLabel(Number(versionRow.version)),
                previousVersion: versionRow.previous_version === null ? null : GenerateDatasetVersionLabel(Number(versionRow.previous_version)),
                rowCount: versionRow.row_count === null ? null : Number(versionRow.row_count),
                fileSize: versionRow.filesize === null ? null : Number(versionRow.filesize),
                isProcessed: versionRow.is_processed === TrueFalse.True,
                processingStatus: versionRow.processing_status,
                processingInitiatedOn: versionRow.processing_initiated_on,
                processingCompletedOn: versionRow.processing_completed_on,
                processingTime: versionRow.processing_time === null ? null : Number(versionRow.processing_time)
            });

            versionDetails.set(datasetId, list);
        }

        return versionDetails;
    }


    /* Sends a message to the dataset processing queue; the job picks the work by its actionType. */
    static async SendToDatasetProcessingQueue(Payload: DatasetProcessingPayload): Promise<void> {
        const channel = GetRabbitMqChannel();
        await channel.assertQueue(DatasetProcessingQueue, { durable: true });
        channel.sendToQueue(
            DatasetProcessingQueue,
            Buffer.from(JSON.stringify(Payload)),
            { persistent: true, contentType: "application/json" }
        );
    }


    /* Returns one page of the user's active datasets. */
    static async GetDatasets(UserId: number, Page: number, PageSize: number, Search: string = ""): Promise<DatasetPage> {
        return DatasetBusiness.GetDatasetsByActive(UserId, Page, PageSize, Search, TrueFalse.True);
    }


    /* Returns one page of the user's deleted (recycle bin) datasets. */
    static async GetDeletedDatasets(UserId: number, Page: number, PageSize: number, Search: string = ""): Promise<DatasetPage> {
        return DatasetBusiness.GetDatasetsByActive(UserId, Page, PageSize, Search, TrueFalse.False);
    }


    /* Shared by GetDatasets and GetDeletedDatasets. Returns one page of datasets
    with the given active state, plus the total count. */
    private static async GetDatasetsByActive(UserId: number, Page: number, PageSize: number, Search: string, IsActive: TrueFalse): Promise<DatasetPage> {
        try {
            const pool = await ConnectionPool;
            const { where, params } = BuildWhere(UserId, Search, IsActive);

            // Counts all matching datasets for paging
            const [countRows] = await pool.query<DatasetCountRow[]>(
                `SELECT COUNT(*) AS total FROM T_DATASET ${where}`,
                params
            );

            // Reads one page, with the auto-deletion time for deleted datasets
            const [rows] = await pool.query<DatasetRow[]>(
                `SELECT T_DATASET.id, T_DATASET.dataset_uid, T_DATASET.filename, T_DATASET.extension,
                        T_DATASET.status, T_DATASET.created_on, T_DATASET.uploading_time,
                        T_DATASET.modified_on, T_DATASET.is_active,
                        T_DELETED_DATASET.auto_deletion_time
                 FROM T_DATASET
                 LEFT JOIN T_DELETED_DATASET ON T_DELETED_DATASET.dataset_id = T_DATASET.id
                 ${where}
                 ORDER BY T_DATASET.id DESC
                 LIMIT ? OFFSET ?`,
                [...params, PageSize, (Page - 1) * PageSize]
            );

            // Reads all versions of each dataset on this page, newest first
            const versionDetails = await DatasetBusiness.GetVersionDetailsByDatasetId(rows.map((row) => Number(row.id)));

            return {
                items: rows.map((row) => {
                    const versions = versionDetails.get(Number(row.id)) ?? [];
                    const latestVersion = versions.length > 0 ? versions[0] : null;

                    return {
                        datasetUid: row.dataset_uid,
                        fileName: row.filename,
                        extension: row.extension,
                        status: row.status,
                        uploadedOn: row.created_on,
                        uploadingTime: row.uploading_time === null ? null : Number(row.uploading_time),
                        isProcessed: latestVersion ? latestVersion.isProcessed : false,
                        processingStatus: latestVersion ? latestVersion.processingStatus : DatasetProcessingStatus.NOT_INITIATED,
                        processingCompletedOn: latestVersion ? latestVersion.processingCompletedOn : null,
                        modifiedOn: row.modified_on,
                        isActive: row.is_active === TrueFalse.True,
                        autoDeletionTime: row.auto_deletion_time === null ? null : Number(row.auto_deletion_time),
                        versions
                    };
                }),
                total: Number(countRows[0].total),
                page: Page,
                pageSize: PageSize
            };
        } catch (error: any) {
            throw error;
        }
    }


    /* Returns all of the user's active datasets without paging.
    Used by the dataset dropdown. */
    static async GetAllActiveDatasets(UserId: number): Promise<DatasetPage> {
        try {
            const pool = await ConnectionPool;
            const { where, params } = BuildWhere(UserId, "", TrueFalse.True);

            const [rows] = await pool.query<DatasetRow[]>(
                `SELECT T_DATASET.id, T_DATASET.dataset_uid, T_DATASET.filename, T_DATASET.extension,
                        T_DATASET.status, T_DATASET.created_on, T_DATASET.uploading_time,
                        T_DATASET.modified_on, T_DATASET.is_active
                 FROM T_DATASET
                 ${where}
                 ORDER BY T_DATASET.id DESC`,
                params
            );

            // Reads the latest version of each dataset
            const latestVersions = await DatasetBusiness.GetLatestVersionByDatasetId(rows.map((row) => Number(row.id)));

            const items = rows.map((row) => {
                const version = latestVersions.get(Number(row.id));

                return {
                    datasetUid: row.dataset_uid,
                    fileName: row.filename,
                    extension: row.extension,
                    status: row.status,
                    uploadedOn: row.created_on,
                    uploadingTime: row.uploading_time === null ? null : Number(row.uploading_time),
                    isProcessed: version ? version.is_processed === TrueFalse.True : false,
                    processingStatus: version ? version.processing_status : DatasetProcessingStatus.NOT_INITIATED,
                    processingCompletedOn: version ? version.processing_completed_on : null,
                    modifiedOn: row.modified_on,
                    isActive: row.is_active === TrueFalse.True,
                    autoDeletionTime: null,
                    versions: []
                };
            });

            return {
                items,
                total: items.length,
                page: 1,
                pageSize: items.length
            };
        } catch (error: any) {
            throw error;
        }
    }


    /* Queues an uploaded dataset for processing: marks it IN_QUEUE, adds a history row
    and sends its id to RabbitMQ. Returns an error message, or null on success. */
    static async Process(UserId: number, DatasetUid: string): Promise<string | null> {
        const datasetIdOrError = await CommonBusiness.ResolveDatasetOwnership(DatasetUid, UserId, Status.Active);
        if (typeof datasetIdOrError === "string") {
            return datasetIdOrError;
        }

        const pool = await ConnectionPool;

        // Checks the upload is complete
        const [rows] = await pool.query<DatasetOwnerRow[]>(
            `SELECT id, created_by, status
             FROM T_DATASET
             WHERE dataset_uid = ?
             LIMIT 1`,
            [DatasetUid]
        );

        const dataset = rows[0];

        if (dataset.status !== FileUploadStatus.COMPLETED) {
            return "Dataset upload is not completed yet.";
        }

        // Reads version 1 of the dataset, which the upload creates
        const version = await DatasetBusiness.GetDatasetVersionRow(pool, dataset.id, 1);

        if (version === null) {
            return "Dataset upload had an issue. Please delete this unprocessed dataset and upload it again.";
        }

        // Checks version 1 isn't queued or processed
        if (version.processing_status === DatasetProcessingStatus.IN_QUEUE
            || version.processing_status === DatasetProcessingStatus.PROCESSING) {
            return "Dataset is already queued or being processed.";
        }

        if (version.processing_status === DatasetProcessingStatus.PROCESSED) {
            return "Dataset is already processed.";
        }

        // Marks version 1 IN_QUEUE and adds a history row in one transaction
        const connection = await pool.getConnection();
        try {
            await connection.beginTransaction();

            await connection.execute(
                `UPDATE T_DATASET_VERSION
                 SET processing_status = ?, processing_initiated_on = NULL,
                     processing_completed_on = NULL, processing_time = NULL
                 WHERE id = ?`,
                [DatasetProcessingStatus.IN_QUEUE, version.id]
            );

            await this.InsertIntoDatasetHistory(
                connection,
                dataset.id,
                DatasetActionType.DATASET_PROCESSING_QUEUED,
                "Dataset has been queued for processing."
            );

            await connection.commit();
        } catch (error) {
            try { await connection.rollback(); } catch { /* ignore */ }
            throw error;
        } finally {
            connection.release();
        }

        // Sends version 1 to the processing queue to convert the raw file to parquet
        await DatasetBusiness.SendToDatasetProcessingQueue({
            datasetId: Number(dataset.id),
            datasetVersion: 1,
            actionType: DatasetProcessingActionType.RAW_TO_INGESTION_PROCESSING
        });

        return null;
    }


    /* Returns the details and columns of one version of a dataset, or an error message.
    Upload fields come from T_DATASET; size, row count and processing fields come from the version. */
    static async GetDetails(UserId: number, DatasetUid: string, DatasetVersion: number): Promise<DatasetDetailResult | string> {
        const datasetIdOrError = await CommonBusiness.ResolveDatasetOwnership(DatasetUid, UserId, Status.Active);
        if (typeof datasetIdOrError === "string") {
            return datasetIdOrError;
        }

        if (!Number.isInteger(DatasetVersion) || DatasetVersion <= 0) {
            return "A valid dataset version is required.";
        }

        const pool = await ConnectionPool;

        // Reads the upload details of the dataset together with the requested version
        const [datasetRows] = await pool.query<DatasetDetailRow[]>(
            `SELECT T_DATASET.id, T_DATASET.dataset_uid, T_DATASET.filename, T_DATASET.extension,
                    T_DATASET.status, T_DATASET.initiated_on, T_DATASET.upload_completed_on,
                    T_DATASET.uploading_time, T_DATASET.created_on,
                    T_DATASET.modified_on, T_DATASET.is_active,
                    T_DATASET_VERSION.id AS dataset_version_id, T_DATASET_VERSION.filesize,
                    T_DATASET_VERSION.row_count, T_DATASET_VERSION.is_processed,
                    T_DATASET_VERSION.processing_status, T_DATASET_VERSION.processing_initiated_on,
                    T_DATASET_VERSION.processing_completed_on, T_DATASET_VERSION.processing_time
             FROM T_DATASET
             INNER JOIN T_DATASET_VERSION
                ON T_DATASET_VERSION.dataset_id = T_DATASET.id
               AND T_DATASET_VERSION.version = ?
               AND T_DATASET_VERSION.is_active = ?
             WHERE T_DATASET.dataset_uid = ?
             LIMIT 1`,
            [DatasetVersion, TrueFalse.True, DatasetUid]
        );

        // The dataset exists (ownership was checked), so no row means the version is missing
        if (datasetRows.length === 0) {
            return "Dataset version not found.";
        }

        const row = datasetRows[0];

        // Reads the columns of this version
        const [columnRows] = await pool.query<DatasetColumnRow[]>(
            `SELECT id, column_name, type, nullable, unique_count, null_value_count, modified_on
             FROM T_COLUMN
             WHERE dataset_id = ? AND dataset_version_id = ?
             ORDER BY id ASC`,
            [row.id, row.dataset_version_id]
        );

        const dataset: DatasetDetailItem = {
            datasetUid: row.dataset_uid,
            fileName: row.filename,
            extension: row.extension,
            fileSize: row.filesize === null ? null : Number(row.filesize),
            status: row.status,
            uploadInitiatedOn: row.initiated_on,
            uploadCompletedOn: row.upload_completed_on,
            uploadingTime: row.uploading_time === null ? null : Number(row.uploading_time),
            uploadedOn: row.created_on,
            rowCount: row.row_count === null ? null : Number(row.row_count),
            isProcessed: row.is_processed === TrueFalse.True,
            processingStatus: row.processing_status,
            processingInitiatedOn: row.processing_initiated_on,
            processingCompletedOn: row.processing_completed_on,
            processingTime: row.processing_time === null ? null : Number(row.processing_time),
            modifiedOn: row.modified_on,
            isActive: row.is_active === TrueFalse.True
        };

        // Columns are created when processing completes, so that time is their created_on
        const columns: DatasetColumnItem[] = columnRows.map((Column) => ({
            id: Number(Column.id),
            columnName: Column.column_name,
            type: Column.type,
            nullable: Column.nullable === TrueFalse.True,
            uniqueCount: Number(Column.unique_count),
            nullValueCount: Number(Column.null_value_count),
            createdOn: row.processing_completed_on,
            modifiedOn: Column.modified_on
        }));

        return { dataset, columns };
    }


    /* Returns the first N rows of one processed version of a dataset with its column info.
    Python reads only those rows, so large files are fine. Returns an error message on failure. */
    static async Preview(UserId: number, DatasetUid: string, DatasetVersion: number): Promise<DatasetPreviewResult | string> {
        const datasetIdOrError = await CommonBusiness.ResolveDatasetOwnership(DatasetUid, UserId, Status.Active);
        if (typeof datasetIdOrError === "string") {
            return datasetIdOrError;
        }

        if (!Number.isInteger(DatasetVersion) || DatasetVersion <= 0) {
            return "A valid dataset version is required.";
        }

        const datasetId = datasetIdOrError;
        const pool = await ConnectionPool;

        // Checks the version exists and is processed
        const version = await DatasetBusiness.GetDatasetVersionRow(pool, datasetId, DatasetVersion);

        if (version === null) {
            return "Dataset version not found.";
        }

        if (version.is_processed !== TrueFalse.True) {
            return "Dataset version is not processed yet.";
        }

        // Reads the file name of the dataset and the row count of the version
        const [datasetRows] = await pool.query<DatasetDetailRow[]>(
            `SELECT T_DATASET.dataset_uid, T_DATASET.filename, T_DATASET.extension, T_DATASET_VERSION.row_count
             FROM T_DATASET_VERSION
             INNER JOIN T_DATASET ON T_DATASET.id = T_DATASET_VERSION.dataset_id
             WHERE T_DATASET_VERSION.id = ?
             LIMIT 1`,
            [version.id]
        );

        const dataset = datasetRows[0];

        // Reads the columns of this version
        const [columnRows] = await pool.query<DatasetColumnRow[]>(
            `SELECT id, column_name, type, nullable, unique_count, modified_on
             FROM T_COLUMN
             WHERE dataset_id = ? AND dataset_version_id = ?
             ORDER BY id ASC`,
            [datasetId, version.id]
        );

        if (columnRows.length === 0) {
            return "No columns are available for this dataset version.";
        }

        // Reads the top rows from the version's parquet file through Python
        const ingestPath = BuildIngestVersionedFilePath(DatasetUid, DatasetVersion);

        const response = await RunPython<Record<string, unknown>[]>(
            "PreviewDataset",
            { FilePath: ingestPath, TopN: TopNRowDatasetPreview },
            PythonProcessingTimeoutMs
        );

        if (!response.success || !response.data) {
            await Logger.Error("Preview Python Error", new Error(response.message), UserId);
            return "Could not read the dataset file. Please try again.";
        }

        const columns: DatasetPreviewColumn[] = columnRows.map((Column) => ({
            id: Number(Column.id),
            columnName: Column.column_name,
            type: Column.type,
            nullable: Column.nullable === TrueFalse.True,
            uniqueCount: Number(Column.unique_count)
        }));

        return {
            datasetUid: dataset.dataset_uid,
            fileName: dataset.filename,
            extension: dataset.extension,
            columns,
            rows: response.data,
            rowCount: dataset.row_count === null ? null : Number(dataset.row_count),
            topN: TopNRowDatasetPreview
        };
    }


    /* Returns the path and download name of the original uploaded file.
    Works for unprocessed datasets too. Returns an error message on failure. */
    static async ResolveDownloadRawDataset(UserId: number, DatasetUid: string): Promise<DatasetRawDownloadPlan | string> {
        const datasetIdOrError = await CommonBusiness.ResolveDatasetOwnership(DatasetUid, UserId, Status.Active);
        if (typeof datasetIdOrError === "string") {
            return datasetIdOrError;
        }

        const pool = await ConnectionPool;

        const [rows] = await pool.query<DatasetDetailRow[]>(
            `SELECT id, dataset_uid, filename, extension, status, created_by, is_active
             FROM T_DATASET
             WHERE dataset_uid = ?
             LIMIT 1`,
            [DatasetUid]
        );

        const dataset = rows[0];

        if (dataset.status !== FileUploadStatus.COMPLETED) {
            return "Dataset upload is not completed yet.";
        }

        const filePath = BuildRawFilePath(DatasetUid, dataset.extension);

        if (!fs.existsSync(filePath)) {
            return "Raw dataset file is missing on disk.";
        }

        // Downloads under the dataset's name, not the name stored on disk
        const safeBase = SanitizeDownloadBaseName(dataset.filename);
        const suggestedDownloadName = `${safeBase}${dataset.extension}`;

        return {
            datasetUid: dataset.dataset_uid,
            filePath,
            suggestedDownloadName
        };
    }


    /* Generates the download file(s) of a processed dataset (Excel, CSV or Parquet) in a temp folder.
    The UI then calls DownloadIngestedDataset to fetch them. Returns an error message on failure. */
    static async PrepareDownloadIngestedDataset(UserId: number, DatasetUid: string, DownloadedFileTypeValue: number): Promise<DatasetDownloadPlan | string> {
        const datasetIdOrError = await CommonBusiness.ResolveDatasetOwnership(DatasetUid, UserId, Status.Active);
        if (typeof datasetIdOrError === "string") {
            return datasetIdOrError;
        }

        if (DownloadedFileTypeValue !== DownloadedFileType.Excel
            && DownloadedFileTypeValue !== DownloadedFileType.CSV
            && DownloadedFileTypeValue !== DownloadedFileType.Parquet) {
            return "Invalid download file type.";
        }

        const pool = await ConnectionPool;

        const [rows] = await pool.query<DatasetDetailRow[]>(
            `SELECT id, dataset_uid, filename, extension, created_by,
                    is_processed, processing_status, is_active
             FROM T_DATASET
             WHERE dataset_uid = ?
             LIMIT 1`,
            [DatasetUid]
        );

        const dataset = rows[0];

        if (dataset.is_processed !== TrueFalse.True) {
            return "Dataset is not processed yet.";
        }

        // Asks Python to write the download file(s)
        const generatedFileName = SanitizeDownloadBaseName(dataset.filename);
        const destinationFolderPath = BuildDatasetDownloadFolderPath(UserId, DatasetUid);
        const ingestPath = BuildIngestFilePath(DatasetUid);

        const response = await RunPython<{ files: string[]; format: "excel" | "csv" | "parquet" }>(
            "GenerateDownloadableIngestedDatasetFile",
            {
                IngestDatasetFilepath: ingestPath,
                DestinationFolderpath: destinationFolderPath,
                GeneratedFileName: generatedFileName,
                DownloadedFileType: DownloadedFileTypeValue
            },
            PythonProcessingTimeoutMs
        );

        if (!response.success || !response.data) {
            await Logger.Error("PrepareDownloadIngestedDataset Python Error", new Error(response.message), UserId);
            return "Could not prepare the dataset for download. Please try again.";
        }

        // Excel output can be several files, so it's downloaded as a zip
        const isArchive = response.data.format === "excel";
        const suggestedDownloadName = isArchive ? `${generatedFileName}.zip` : response.data.files[0];

        return {
            datasetUid: dataset.dataset_uid,
            downloadedFileType: DownloadedFileTypeValue,
            format: response.data.format,
            files: response.data.files,
            suggestedDownloadName,
            isArchive
        };
    }


    /* Finds the files PrepareDownloadIngestedDataset generated and returns what to send:
    one CSV/Parquet file, or the Excel files to zip. Returns an error message on failure. */
    static async ResolveDownloadIngestedDataset(UserId: number, DatasetUid: string): Promise<DatasetDownloadPlan | string> {
        const datasetIdOrError = await CommonBusiness.ResolveDatasetOwnership(DatasetUid, UserId, Status.Active);
        if (typeof datasetIdOrError === "string") {
            return datasetIdOrError;
        }

        const pool = await ConnectionPool;

        const [rows] = await pool.query<DatasetDetailRow[]>(
            `SELECT id, dataset_uid, filename, extension, created_by,
                    is_processed, processing_status, is_active
             FROM T_DATASET
             WHERE dataset_uid = ?
             LIMIT 1`,
            [DatasetUid]
        );

        const dataset = rows[0];

        if (dataset.is_processed !== TrueFalse.True) {
            return "Dataset is not processed yet.";
        }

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


    /* Renames a dataset and adds a history row in one transaction.
    Returns an error message, or null on success. */
    static async UpdateName(UserId: number, DatasetUid: string, NewName: string): Promise<string | null> {
        const datasetIdOrError = await CommonBusiness.ResolveDatasetOwnership(DatasetUid, UserId, Status.Active);
        if (typeof datasetIdOrError === "string") {
            return datasetIdOrError;
        }

        const trimmed = (NewName ?? "").trim();

        if (trimmed.length === 0) {
            return "Dataset name is required.";
        }

        if (trimmed.length > 255) {
            return "Dataset name must be 255 characters or fewer.";
        }

        // Blocks characters that aren't allowed in file names
        if (/[\\/:*?"<>|\x00-\x1f]/.test(trimmed)) {
            return "Dataset name contains invalid characters.";
        }

        const datasetId = datasetIdOrError;
        const pool = await ConnectionPool;

        // Reads the current name for the history message
        const [nameRows] = await pool.query<DatasetNameRow[]>(
            `SELECT filename FROM T_DATASET WHERE id = ? LIMIT 1`,
            [datasetId]
        );

        const previousName = nameRows[0].filename;

        // Rejects renaming to the same name
        if (previousName === trimmed) {
            return "You can not rename the dataset to the same name it already has.";
        }

        // Renames the dataset and adds a history row in one transaction
        const connection = await pool.getConnection();
        try {
            await connection.beginTransaction();

            await connection.execute(
                `UPDATE T_DATASET SET filename = ?, modified_on = NOW(3) WHERE id = ?`,
                [trimmed, datasetId]
            );

            await this.InsertIntoDatasetHistory(
                connection,
                datasetId,
                DatasetActionType.DATASET_RENAMING,
                `Renamed dataset from [${previousName}] to [${trimmed}].`
            );

            await connection.commit();
            return null;
        } catch (error) {
            try { await connection.rollback(); } catch { /* ignore */ }
            throw error;
        } finally {
            connection.release();
        }
    }


    /* Renames a column by creating the next version of the dataset from the given version.
    Inserts the new version IN_QUEUE and sends it to the processing queue, which does the rename.
    Returns an error message, or null on success. */
    static async UpdateColumnName(UserId: number, DatasetUid: string, DatasetVersion: number, ColumnId: number, NewName: string): Promise<string | null> {
        const datasetIdOrError = await CommonBusiness.ResolveDatasetOwnership(DatasetUid, UserId, Status.Active);
        if (typeof datasetIdOrError === "string") {
            return datasetIdOrError;
        }

        if (!Number.isInteger(DatasetVersion) || DatasetVersion <= 0) {
            return "A valid dataset version is required.";
        }

        if (!Number.isFinite(ColumnId) || ColumnId <= 0) {
            return "A valid column id is required.";
        }

        const trimmed = (NewName ?? "").trim();

        if (trimmed.length === 0) {
            return "Column name is required.";
        }

        if (trimmed.length > 500) {
            return "Column name must be 500 characters or fewer.";
        }

        if (/[\x00-\x1f]/.test(trimmed)) {
            return "Column name contains invalid characters.";
        }

        const datasetId = datasetIdOrError;
        const pool = await ConnectionPool;

        // Checks the source version exists and is processed
        const sourceVersion = await DatasetBusiness.GetDatasetVersionRow(pool, datasetId, DatasetVersion);

        if (sourceVersion === null) {
            return "Dataset version not found.";
        }

        if (sourceVersion.is_processed !== TrueFalse.True) {
            return "Dataset version is not processed yet.";
        }

        // Reads the column's current name in the source version
        const [columnLookup] = await pool.query<ColumnLookupRow[]>(
            `SELECT column_name FROM T_COLUMN WHERE id = ? AND dataset_id = ? AND dataset_version_id = ? LIMIT 1`,
            [ColumnId, datasetId, sourceVersion.id]
        );

        if (columnLookup.length === 0) {
            return "Column not found for this dataset version.";
        }

        const oldName = columnLookup[0].column_name;

        if (oldName === trimmed) {
            return null;
        }

        // Checks no other column of the source version already has the new name
        const [nameClash] = await pool.query<ColumnLookupRow[]>(
            `SELECT column_name FROM T_COLUMN WHERE dataset_id = ? AND dataset_version_id = ? AND column_name = ? AND id <> ? LIMIT 1`,
            [datasetId, sourceVersion.id, trimmed, ColumnId]
        );

        if (nameClash.length > 0) {
            return `A column named [${trimmed}] already exists in this dataset version.`;
        }

        // Takes the next version from the version counter
        const newVersion = await DatasetBusiness.GetNextDatasetVersion(pool, datasetId, UserId);

        const connection = await pool.getConnection();
        try {
            await connection.beginTransaction();

            // Inserts the next version IN_QUEUE, superseding the source version
            await connection.execute(
                `INSERT INTO T_DATASET_VERSION
                    (dataset_id, version, supersedes_id, is_processed, processing_status, created_by)
                 SELECT dataset_id, ?, id, ?, ?, ?
                 FROM T_DATASET_VERSION
                 WHERE id = ?`,
                [newVersion, TrueFalse.False, DatasetProcessingStatus.IN_QUEUE, UserId, sourceVersion.id]
            );

            await connection.execute(
                `UPDATE T_DATASET SET modified_on = NOW(3) WHERE id = ?`,
                [datasetId]
            );

            await this.InsertIntoDatasetHistory(
                connection,
                datasetId,
                DatasetActionType.COLUMN_RENAMING,
                `Queued renaming column [${oldName}] to [${trimmed}] from ${GenerateDatasetVersionLabel(DatasetVersion)} as ${GenerateDatasetVersionLabel(newVersion)}.`
            );

            await connection.commit();
        } catch (error) {
            try { await connection.rollback(); } catch { /* ignore */ }
            throw error;
        } finally {
            connection.release();
        }

        // Sends the new version to the processing queue to do the rename
        await DatasetBusiness.SendToDatasetProcessingQueue({
            datasetId,
            datasetVersion: newVersion,
            actionType: DatasetProcessingActionType.COLUMN_RENAMING,
            sourceDatasetVersion: DatasetVersion,
            columnId: ColumnId,
            newColumnName: trimmed
        });

        return null;
    }


    /* Deletes a column by creating the next version of the dataset from the given version.
    Inserts the new version IN_QUEUE and sends it to the processing queue, which does the delete.
    Returns an error message, or null on success. */
    static async DeleteColumn(UserId: number, DatasetUid: string, DatasetVersion: number, ColumnId: number): Promise<string | null> {
        const datasetIdOrError = await CommonBusiness.ResolveDatasetOwnership(DatasetUid, UserId, Status.Active);
        if (typeof datasetIdOrError === "string") {
            return datasetIdOrError;
        }

        if (!Number.isInteger(DatasetVersion) || DatasetVersion <= 0) {
            return "A valid dataset version is required.";
        }

        if (!Number.isFinite(ColumnId) || ColumnId <= 0) {
            return "A valid column id is required.";
        }

        const datasetId = datasetIdOrError;
        const pool = await ConnectionPool;

        // Checks the source version exists and is processed
        const sourceVersion = await DatasetBusiness.GetDatasetVersionRow(pool, datasetId, DatasetVersion);

        if (sourceVersion === null) {
            return "Dataset version not found.";
        }

        if (sourceVersion.is_processed !== TrueFalse.True) {
            return "Dataset version is not processed yet.";
        }

        // Reads the source version's columns to find the one to delete
        const [columnRows] = await pool.query<DatasetColumnRow[]>(
            `SELECT id, column_name FROM T_COLUMN WHERE dataset_id = ? AND dataset_version_id = ?`,
            [datasetId, sourceVersion.id]
        );

        const column = columnRows.find((Column) => Number(Column.id) === ColumnId);

        if (column === undefined) {
            return "Column not found for this dataset version.";
        }

        if (columnRows.length <= 1) {
            return "Cannot delete the last remaining column.";
        }

        const columnName = column.column_name;

        // Takes the next version from the version counter
        const newVersion = await DatasetBusiness.GetNextDatasetVersion(pool, datasetId, UserId);

        const connection = await pool.getConnection();
        try {
            await connection.beginTransaction();

            // Inserts the next version IN_QUEUE, superseding the source version
            await connection.execute(
                `INSERT INTO T_DATASET_VERSION
                    (dataset_id, version, supersedes_id, is_processed, processing_status, created_by)
                 SELECT dataset_id, ?, id, ?, ?, ?
                 FROM T_DATASET_VERSION
                 WHERE id = ?`,
                [newVersion, TrueFalse.False, DatasetProcessingStatus.IN_QUEUE, UserId, sourceVersion.id]
            );

            await connection.execute(
                `UPDATE T_DATASET SET modified_on = NOW(3) WHERE id = ?`,
                [datasetId]
            );

            await this.InsertIntoDatasetHistory(
                connection,
                datasetId,
                DatasetActionType.COLUMN_DELETION,
                `Queued deleting column [${columnName}] from ${GenerateDatasetVersionLabel(DatasetVersion)} as ${GenerateDatasetVersionLabel(newVersion)}.`
            );

            await connection.commit();
        } catch (error) {
            try { await connection.rollback(); } catch { /* ignore */ }
            throw error;
        } finally {
            connection.release();
        }

        // Sends the new version to the processing queue to do the delete
        await DatasetBusiness.SendToDatasetProcessingQueue({
            datasetId,
            datasetVersion: newVersion,
            actionType: DatasetProcessingActionType.COLUMN_DELETION,
            sourceDatasetVersion: DatasetVersion,
            columnId: ColumnId
        });

        return null;
    }


    /* Moves a dataset to the recycle bin (is_active = 0) and schedules its permanent deletion.
    Not allowed while it's queued or processing. Returns an error message, or null on success. */
    static async Delete(UserId: number, DatasetUid: string): Promise<string | null> {
        const datasetIdOrError = await CommonBusiness.ResolveDatasetOwnership(DatasetUid, UserId, Status.Active);
        if (typeof datasetIdOrError === "string") {
            return datasetIdOrError;
        }

        const datasetId = datasetIdOrError;
        const pool = await ConnectionPool;

        // Checks no version is queued or processing; a dataset with no version (failed upload) can still be deleted
        const [busyVersions] = await pool.query<(RowDataPacket & { version: number; processing_status: number })[]>(
            `SELECT version, processing_status
             FROM T_DATASET_VERSION
             WHERE dataset_id = ? AND processing_status IN (?)
             ORDER BY version
             LIMIT 1`,
            [datasetId, [DatasetProcessingStatus.IN_QUEUE, DatasetProcessingStatus.PROCESSING]]
        );

        if (busyVersions.length > 0) {
            const busy = busyVersions[0];
            const label = GenerateDatasetVersionLabel(Number(busy.version));

            return busy.processing_status === DatasetProcessingStatus.PROCESSING
                ? `${label} of this dataset is currently being processed. Try again once it finishes.`
                : `${label} of this dataset is currently in the processing queue. Try again once it finishes.`;
        }

        // Time (UNIX seconds) after which the dataset can be permanently deleted
        const autoDeletionTime = Math.floor(Date.now() / 1000) + AutoDeletionDays * SecondsPerDay;

        const connection = await pool.getConnection();
        try {
            await connection.beginTransaction();

            await connection.execute(
                `UPDATE T_DATASET SET is_active = ? WHERE id = ?`,
                [TrueFalse.False, datasetId]
            );

            // Schedules the deletion; deleting again later just resets the time
            await connection.execute(
                `INSERT INTO T_DELETED_DATASET (dataset_id, auto_deletion_time)
                 VALUES (?, ?)
                 ON DUPLICATE KEY UPDATE auto_deletion_time = VALUES(auto_deletion_time)`,
                [datasetId, autoDeletionTime]
            );

            await this.InsertIntoDatasetHistory(
                connection,
                datasetId,
                DatasetActionType.DATASET_DELETION,
                "Deleted dataset. Moved into recycle bin."
            );

            await connection.commit();
            return null;
        } catch (error) {
            try { await connection.rollback(); } catch { /* ignore */ }
            throw error;
        } finally {
            connection.release();
        }
    }


    /* Deletes a dataset version and every version that supersedes it, directly or through other versions.
    Backs up their parquet files first; on any error restores the files and rolls back, so it's all or nothing.
    Returns an error message, or null on success. */
    static async DeleteVersion(UserId: number, DatasetUid: string, DatasetVersion: number): Promise<string | null> {
        const datasetIdOrError = await CommonBusiness.ResolveDatasetOwnership(DatasetUid, UserId, Status.Active);
        if (typeof datasetIdOrError === "string") {
            return datasetIdOrError;
        }

        if (!Number.isInteger(DatasetVersion) || DatasetVersion <= 0) {
            return "A valid dataset version is required.";
        }

        const datasetId = datasetIdOrError;
        const pool = await ConnectionPool;

        // Files that were backed up, so a failure can put them back
        const backups: { filePath: string; backupPath: string }[] = [];

        const connection = await pool.getConnection();
        try {
            await connection.beginTransaction();

            // Locks the dataset row so no new version can be added while deleting
            await connection.query(`SELECT id FROM T_DATASET WHERE id = ? FOR UPDATE`, [datasetId]);

            // Reads the selected version and all versions that supersede it, at any depth
            const [treeRows] = await connection.query<(RowDataPacket & { id: number; version: number; processing_status: number })[]>(
                `WITH RECURSIVE VersionTree AS (
                     SELECT id, version, processing_status
                     FROM T_DATASET_VERSION
                     WHERE dataset_id = ? AND version = ? AND is_active = ?
                     UNION ALL
                     SELECT ChildVersion.id, ChildVersion.version, ChildVersion.processing_status
                     FROM T_DATASET_VERSION AS ChildVersion
                     INNER JOIN VersionTree ON ChildVersion.supersedes_id = VersionTree.id
                     WHERE ChildVersion.is_active = ?
                 )
                 SELECT id, version, processing_status FROM VersionTree ORDER BY version`,
                [datasetId, DatasetVersion, TrueFalse.True, TrueFalse.True]
            );

            if (treeRows.length === 0) {
                await connection.rollback();
                return "Dataset version not found.";
            }

            // Checks none of these versions is queued or processing
            const busy = treeRows.find((Row) => Row.processing_status === DatasetProcessingStatus.IN_QUEUE
                || Row.processing_status === DatasetProcessingStatus.PROCESSING);

            if (busy !== undefined) {
                await connection.rollback();
                return `${GenerateDatasetVersionLabel(Number(busy.version))} is currently queued or being processed. Try again once it finishes.`;
            }

            const versionLabels = treeRows.map((Row) => GenerateDatasetVersionLabel(Number(Row.version)));

            // Backs up each version's parquet file next to it (failed versions may have no file)
            for (const Row of treeRows) {
                const filePath = BuildIngestVersionedFilePath(DatasetUid, Number(Row.version));

                if (!fs.existsSync(filePath)) {
                    continue;
                }

                const backupPath = filePath.replace(/\.parquet$/, "_bkp.parquet");
                await fs.promises.copyFile(filePath, backupPath);
                backups.push({ filePath, backupPath });
            }

            // Marks the versions inactive
            await connection.query(
                `UPDATE T_DATASET_VERSION SET is_active = ?, modified_on = NOW(3) WHERE id IN (?)`,
                [TrueFalse.False, treeRows.map((Row) => Row.id)]
            );

            await connection.execute(
                `UPDATE T_DATASET SET modified_on = NOW(3) WHERE id = ?`,
                [datasetId]
            );

            await this.InsertIntoDatasetHistory(
                connection,
                datasetId,
                DatasetActionType.DATASET_VERSION_DELETION,
                `Deleted ${versionLabels.join(", ")}.`
            );

            // Deletes the versions' parquet files
            for (const Backup of backups) {
                await fs.promises.rm(Backup.filePath, { force: true });
            }

            await connection.commit();
        } catch (error) {
            try { await connection.rollback(); } catch { /* ignore */ }

            // Puts the files back from their backups, then removes the backups
            for (const Backup of backups) {
                try {
                    await fs.promises.copyFile(Backup.backupPath, Backup.filePath);
                    await fs.promises.rm(Backup.backupPath, { force: true });
                } catch (restoreError) {
                    await Logger.Error(`Failed to restore ${Backup.filePath} from ${Backup.backupPath}`, restoreError, String(UserId));
                }
            }

            throw error;
        } finally {
            connection.release();
        }

        // Removes the backups once everything is committed
        for (const Backup of backups) {
            try {
                await fs.promises.rm(Backup.backupPath, { force: true });
            } catch (cleanupError) {
                await Logger.Error(`Failed to remove backup ${Backup.backupPath}`, cleanupError, String(UserId));
            }
        }

        return null;
    }


    /* Restores a dataset from the recycle bin and cancels its scheduled deletion.
    Returns an error message, or null on success. */
    static async Restore(UserId: number, DatasetUid: string): Promise<string | null> {
        const datasetIdOrError = await CommonBusiness.ResolveDatasetOwnership(DatasetUid, UserId, Status.Inactive);
        if (typeof datasetIdOrError === "string") {
            return datasetIdOrError;
        }

        const pool = await ConnectionPool;

        const connection = await pool.getConnection();
        try {
            await connection.beginTransaction();

            await connection.execute(
                `UPDATE T_DATASET SET is_active = ?, modified_on = NOW(3) WHERE id = ?`,
                [TrueFalse.True, datasetIdOrError]
            );

            // Cancels the scheduled deletion
            await connection.execute(
                `DELETE FROM T_DELETED_DATASET WHERE dataset_id = ?`,
                [datasetIdOrError]
            );

            await this.InsertIntoDatasetHistory(
                connection,
                datasetIdOrError,
                DatasetActionType.DATASET_RESTORATION,
                "Restored deleted dataset from recycle bin."
            );

            await connection.commit();
            return null;
        } catch (error) {
            try { await connection.rollback(); } catch { /* ignore */ }
            throw error;
        } finally {
            connection.release();
        }
    }
}
