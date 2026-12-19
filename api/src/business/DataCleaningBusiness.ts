import { ConnectionPool } from "../data-access-layer/database";
import {
    MissingValueReplacementStrategyItem,
    HandleMissingValueRequest,
    MissingValueHandlingQueuePayload,
    ColumnByIdRow,
    ColumnNameRow,
    DuplicateSummaryRequest,
    DuplicateSummaryResult,
    HandleDuplicatesRequest,
    DuplicateHandlingQueuePayload
} from "../entity/DataCleaningEntity";
import { Dropdown, DropdownRow } from "../entity/CommonEntity";
import { DataType, NUMERIC_TYPES, ORDERED_TYPES, ANY_SCALAR_TYPES } from "../enum/DataType";
import { DropdownTypeMaster, DuplicateHandlingStrategy, MissingValueReplacementStrategy } from "../enum/DropdownEnum";
import { DatasetProcessingStatus } from "../enum/DatasetProcessingStatus";
import { DatasetActionType } from "../enum/DatasetActionType";
import { Status, TrueFalse } from "../enum/CommonEnum";
import { CommonBusiness } from "./CommonBusiness";
import { DatasetBusiness } from "./DatasetBusiness";
import { BuildIngestVersionedFilePath, GenerateDatasetVersionLabel } from "../util/DatasetUtil";
import { GetRabbitMqChannel } from "../config/RabbitMqConfig";
import { RedisCaching } from "../caching/RedisCaching";
import { GetDuplicateHandlingStrategiesCacheKey, GetDuplicateKeepOrdersCacheKey, GetMissingValueReplacementStrategiesCacheKey } from "../util/CacheKeyUtil";
import { Logger } from "../log/Logger";
import { RunPython } from "../python-manager/PythonManager";

const MissingValueHandlingQueue = process.env.RABBITMQ_MISSING_VALUE_HANDLING_QUEUE_NAME || "MISSING_VALUE_HANDLING";

const DuplicateHandlingQueue = process.env.RABBITMQ_DUPLICATE_HANDLING_QUEUE_NAME || "DUPLICATE_HANDLING";

const PythonProcessingTimeoutMs = Number(process.env.DATASET_PROCESSING_TIMEOUT_MS) || 30 * 60 * 1000;

// How many of the largest duplicate groups the summary shows as samples
const DuplicateSampleGroupCount = 5;

// Column data types each replacement strategy can be applied to
const ALLOWED_DATATYPES_BY_STRATEGY: Record<MissingValueReplacementStrategy, DataType[]> = {
    [MissingValueReplacementStrategy.Mean]: NUMERIC_TYPES,
    [MissingValueReplacementStrategy.Median]: NUMERIC_TYPES,
    [MissingValueReplacementStrategy.Mode]: ANY_SCALAR_TYPES,
    [MissingValueReplacementStrategy.Min]: ORDERED_TYPES,
    [MissingValueReplacementStrategy.Max]: ORDERED_TYPES,
    [MissingValueReplacementStrategy.Constant]: ANY_SCALAR_TYPES,
    [MissingValueReplacementStrategy.ForwardFill]: ANY_SCALAR_TYPES,
    [MissingValueReplacementStrategy.BackwardFill]: ANY_SCALAR_TYPES,
};

export class DataCleaningBusiness {
    /* Returns the active missing-value replacement strategies, each with the column data types it can be applied to.
    Served from Redis when cached; otherwise read from T_DROPDOWN and cached with the default expiry. */
    static async DoGetMissingValueReplacementStrategies(): Promise<MissingValueReplacementStrategyItem[]> {
        const cacheKey = GetMissingValueReplacementStrategiesCacheKey();

        // Returns the cached list when there is one
        const cached = await RedisCaching.GetCachedList<MissingValueReplacementStrategyItem>(cacheKey);
        if (cached) {
            return cached;
        }

        const strategies = await CommonBusiness.GetDropdownList(DropdownTypeMaster.MissingValueReplacement);

        // Maps each dropdown value to a strategy item; the dropdown id is the strategy enum
        const items = strategies.map(strategy => {
            const key = String(strategy.id) as MissingValueReplacementStrategy;
            return {
                replacementStrategyName: strategy.text,
                replacmentStrategyEnum: key,
                replacmentStrategyDescription: strategy.hoverText ?? "",
                allowedDatatypeToBePerformedOn: ALLOWED_DATATYPES_BY_STRATEGY[key] ?? []
            };
        });

        await DataCleaningBusiness.CacheStrategies(cacheKey, items);
        return items;
    }

    /* Returns the active duplicate-handling strategies as dropdown items: id is the strategy enum,
    text its name, hoverText its description. Served from Redis when cached, otherwise read from T_DROPDOWN and cached. */
    static async DoGetDuplicateHandlingStrategies(): Promise<Dropdown[]> {
        const cacheKey = GetDuplicateHandlingStrategiesCacheKey();

        // Returns the cached list when there is one
        const cached = await RedisCaching.GetCachedList<Dropdown>(cacheKey);
        if (cached) {
            return cached;
        }

        const strategies = await CommonBusiness.GetDropdownList(DropdownTypeMaster.DuplicateHandling);

        await DataCleaningBusiness.CacheStrategies(cacheKey, strategies);
        return strategies;
    }

    /* Returns the active keep orders of "Keep by column" as dropdown items: id is the order enum,
    text its name, hoverText its description. Served from Redis when cached, otherwise read from T_DROPDOWN and cached. */
    static async DoGetDuplicateKeepOrders(): Promise<Dropdown[]> {
        const cacheKey = GetDuplicateKeepOrdersCacheKey();

        // Returns the cached list when there is one
        const cached = await RedisCaching.GetCachedList<Dropdown>(cacheKey);
        if (cached) {
            return cached;
        }

        const keepOrders = await CommonBusiness.GetDropdownList(DropdownTypeMaster.DuplicateKeepOrder);

        await DataCleaningBusiness.CacheStrategies(cacheKey, keepOrders);
        return keepOrders;
    }

    /* Saves a strategy list in Redis with the default expiry. An empty list isn't saved, so an unseeded list isn't kept,
    and a failed write is only logged: the next call reads the database again. */
    private static async CacheStrategies(CacheKey: string, Strategies: object[]): Promise<void> {
        if (Strategies.length === 0) {
            return;
        }

        try {
            await RedisCaching.Add(CacheKey, JSON.stringify(Strategies));
        } catch (error) {
            await Logger.Error(`Strategy cache write failed for '${CacheKey}'.`, error);
        }
    }

    /* Counts the duplicate rows of a processed dataset version through Python, without changing it.
    Matches on the given key columns, or on every column when none are given. Returns the summary or an error message. */
    static async GetDuplicateSummary(UserId: number, Request: DuplicateSummaryRequest): Promise<DuplicateSummaryResult | string> {
        const datasetUid = (Request?.datasetUid ?? "").trim();
        const datasetVersion = Number(Request?.datasetVersion);
        const keyColumnIds = Array.isArray(Request?.keyColumnIds) ? Request.keyColumnIds.map(Number) : [];

        const datasetIdOrError = await CommonBusiness.ResolveDatasetOwnership(datasetUid, UserId, Status.Active);
        if (typeof datasetIdOrError === "string") {
            return datasetIdOrError;
        }

        const version = await CommonBusiness.ResolveDatasetVersionOwnership(datasetIdOrError, datasetVersion, UserId, Status.Active);
        if (typeof version === "string") {
            return version;
        }

        // Checks the version is processed
        if (version.is_processed !== TrueFalse.True) {
            return "Dataset version is not processed yet.";
        }

        const keyColumns = await DataCleaningBusiness.ResolveKeyColumnNames(datasetIdOrError, version.id, keyColumnIds);
        if (typeof keyColumns === "string") {
            return keyColumns;
        }

        // Asks Python to count the duplicates in this version's parquet
        const response = await RunPython<DuplicateSummaryResult>(
            "GetDuplicateSummary",
            {
                FilePath: BuildIngestVersionedFilePath(datasetUid, datasetVersion),
                KeyColumns: keyColumns,
                IgnoreCase: Request?.ignoreCase === true,
                TrimSpaces: Request?.trimSpaces === true,
                SampleGroupCount: DuplicateSampleGroupCount
            },
            PythonProcessingTimeoutMs
        );

        if (!response.success || !response.data) {
            await Logger.Error("GetDuplicateSummary Python Error", new Error(response.message), UserId);
            return "Could not count the duplicates of this dataset version. Please try again.";
        }

        return response.data;
    }

    /* Handles a column's missing values by creating the next version of the dataset from the given version.
    Inserts the new version IN_QUEUE and sends the job to the missing-value handling queue.
    Returns an error message, or null on success. */
    static async DoHandleMissingValue(UserId: number, Request: HandleMissingValueRequest): Promise<string | null> {
        const datasetUid = (Request?.datasetUid ?? "").trim();
        const datasetVersion = Number(Request?.datasetVersion);
        const columnId = Number(Request?.columnId);
        const strategyEnumRaw = (Request?.strategyEnum ?? "").trim();
        const constantValueRaw = Request?.constantValue ?? null;

        const datasetIdOrError = await CommonBusiness.ResolveDatasetOwnership(datasetUid, UserId, Status.Active);
        if (typeof datasetIdOrError === "string") {
            return datasetIdOrError;
        }

        const sourceVersion = await CommonBusiness.ResolveDatasetVersionOwnership(datasetIdOrError, datasetVersion, UserId, Status.Active);
        if (typeof sourceVersion === "string") {
            return sourceVersion;
        }

        if (!Number.isFinite(columnId) || columnId <= 0) {
            return "A valid column is required.";
        }

        if (strategyEnumRaw === "") {
            return "A valid replacement strategy is required.";
        }

        const datasetId = datasetIdOrError;
        const pool = await ConnectionPool;

        // Checks the source version is processed
        if (sourceVersion.is_processed !== TrueFalse.True) {
            return "Dataset version is not processed yet.";
        }

        // Checks the column exists in the source version and is nullable
        const [columnRows] = await pool.query<ColumnByIdRow[]>(
            `SELECT id, dataset_id, column_name, type, nullable
             FROM T_COLUMN
             WHERE id = ? AND dataset_id = ? AND dataset_version_id = ?
             LIMIT 1`,
            [columnId, datasetId, sourceVersion.id]
        );

        if (columnRows.length === 0) {
            return "Column not found for this dataset version.";
        }

        const column = columnRows[0];

        if (column.nullable !== TrueFalse.True) {
            return "Column is not nullable. Nothing to clean.";
        }

        // Checks the strategy is an active T_DROPDOWN value and fits the column's data type
        const [strategyRows] = await pool.query<DropdownRow[]>(
            `SELECT dropdown_enum, dropdown_name
             FROM T_DROPDOWN
             WHERE dropdown_type = ? AND dropdown_enum = ? AND is_active = ?
             LIMIT 1`,
            [DropdownTypeMaster.MissingValueReplacement, strategyEnumRaw, Status.Active]
        );

        if (strategyRows.length === 0) {
            return "Replacement strategy not found or inactive.";
        }

        const strategyEnum = strategyEnumRaw as MissingValueReplacementStrategy;
        const strategyName = strategyRows[0].dropdown_name;
        const allowed = ALLOWED_DATATYPES_BY_STRATEGY[strategyEnum] ?? [];

        if (!allowed.includes(column.type as DataType)) {
            return "The selected strategy is not applicable to this column's data type.";
        }

        // Checks the Constant strategy has a non-empty value
        let constantValue: string | null = null;

        if (strategyEnum === MissingValueReplacementStrategy.Constant) {
            constantValue = (constantValueRaw ?? "").toString();

            if (constantValue.trim() === "") {
                return "A constant value is required for the Constant strategy.";
            }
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

            await DatasetBusiness.InsertIntoDatasetHistory(
                connection,
                datasetId,
                DatasetActionType.MISSING_VALUE_HANDLING,
                `Queued filling missing values of column [${column.column_name}] with [${strategyName}]${constantValue !== null ? ` (value: "${constantValue}")` : ""} from ${GenerateDatasetVersionLabel(datasetVersion)} as ${GenerateDatasetVersionLabel(newVersion)}.`
            );

            await connection.commit();
        } catch (error) {
            try { await connection.rollback(); } catch { /* ignore */ }
            throw error;
        } finally {
            connection.release();
        }

        // Sends the job to the missing-value handling queue
        const payload: MissingValueHandlingQueuePayload = {
            datasetId,
            datasetUid,
            datasetVersion: newVersion,
            sourceDatasetVersion: datasetVersion,
            columnId,
            columnName: column.column_name,
            columnType: column.type,
            strategyEnum,
            constantValue
        };

        const channel = GetRabbitMqChannel();
        await channel.assertQueue(MissingValueHandlingQueue, { durable: true });
        channel.sendToQueue(
            MissingValueHandlingQueue,
            Buffer.from(JSON.stringify(payload)),
            { persistent: true, contentType: "application/json" }
        );

        return null;
    }

    /* Handles a dataset version's duplicate rows by creating the next version from it.
    Inserts the new version IN_QUEUE and sends the job to the duplicate handling queue.
    Returns an error message, or null on success. */
    static async DoHandleDuplicates(UserId: number, Request: HandleDuplicatesRequest): Promise<string | null> {
        const datasetUid = (Request?.datasetUid ?? "").trim();
        const datasetVersion = Number(Request?.datasetVersion);
        const strategyEnumRaw = (Request?.strategyEnum ?? "").trim();
        const keyColumnIds = Array.isArray(Request?.keyColumnIds) ? Request.keyColumnIds.map(Number) : [];
        const ignoreCase = Request?.ignoreCase === true;
        const trimSpaces = Request?.trimSpaces === true;

        const datasetIdOrError = await CommonBusiness.ResolveDatasetOwnership(datasetUid, UserId, Status.Active);
        if (typeof datasetIdOrError === "string") {
            return datasetIdOrError;
        }

        const sourceVersion = await CommonBusiness.ResolveDatasetVersionOwnership(datasetIdOrError, datasetVersion, UserId, Status.Active);
        if (typeof sourceVersion === "string") {
            return sourceVersion;
        }

        const datasetId = datasetIdOrError;

        // Checks the source version is processed
        if (sourceVersion.is_processed !== TrueFalse.True) {
            return "Dataset version is not processed yet.";
        }

        // Checks the strategy is an active T_DROPDOWN value
        if (strategyEnumRaw === "") {
            return "A duplicate handling strategy is required.";
        }

        const strategyName = await DataCleaningBusiness.GetActiveDropdownName(DropdownTypeMaster.DuplicateHandling, strategyEnumRaw);
        if (strategyName === null) {
            return "Duplicate handling strategy not found or inactive.";
        }

        const strategyEnum = strategyEnumRaw as DuplicateHandlingStrategy;

        const keyColumns = await DataCleaningBusiness.ResolveKeyColumnNames(datasetId, sourceVersion.id, keyColumnIds);
        if (typeof keyColumns === "string") {
            return keyColumns;
        }

        // Checks Keep by column has a column of this version and an active keep order
        let orderByColumn: string | null = null;
        let keepOrderEnum: string | null = null;
        let keepOrderName: string | null = null;

        if (strategyEnum === DuplicateHandlingStrategy.KeepByColumn) {
            const orderByColumnId = Number(Request?.orderByColumnId);
            if (!Number.isInteger(orderByColumnId) || orderByColumnId <= 0) {
                return "Keep by column needs a column to decide by.";
            }

            const orderColumns = await DataCleaningBusiness.ResolveKeyColumnNames(datasetId, sourceVersion.id, [orderByColumnId]);
            if (typeof orderColumns === "string") {
                return "The column to decide by was not found in this dataset version.";
            }
            orderByColumn = orderColumns[0];

            keepOrderEnum = (Request?.keepOrderEnum ?? "").trim();
            keepOrderName = await DataCleaningBusiness.GetActiveDropdownName(DropdownTypeMaster.DuplicateKeepOrder, keepOrderEnum);
            if (keepOrderName === null) {
                return "Keep order not found or inactive.";
            }
        }

        const pool = await ConnectionPool;

        // Takes the next version from the version counter
        const newVersion = await DatasetBusiness.GetNextDatasetVersion(pool, datasetId, UserId);

        // Builds the history message, e.g. "Queued removing duplicates on [Email] with [Keep first] from Version - 2 as Version - 3."
        const action = strategyEnum === DuplicateHandlingStrategy.FlagOnly ? "flagging" : "removing";
        const matchedOn = keyColumns.length > 0 ? `on [${keyColumns.join(", ")}]` : "on all columns";
        const keepDetail = orderByColumn !== null ? ` by [${orderByColumn}] (${keepOrderName})` : "";
        const options = [ignoreCase ? "ignoring case" : "", trimSpaces ? "trimming spaces" : ""].filter(Boolean).join(", ");
        const historyMessage = `Queued ${action} duplicates ${matchedOn} with [${strategyName}]${keepDetail}`
            + `${options ? ` (${options})` : ""} from ${GenerateDatasetVersionLabel(datasetVersion)} as ${GenerateDatasetVersionLabel(newVersion)}.`;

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

            await DatasetBusiness.InsertIntoDatasetHistory(connection, datasetId, DatasetActionType.DUPLICATE_HANDLING, historyMessage);

            await connection.commit();
        } catch (error) {
            try { await connection.rollback(); } catch { /* ignore */ }
            throw error;
        } finally {
            connection.release();
        }

        // Sends the job to the duplicate handling queue
        const payload: DuplicateHandlingQueuePayload = {
            datasetId,
            datasetUid,
            datasetVersion: newVersion,
            sourceDatasetVersion: datasetVersion,
            strategyEnum,
            keyColumns,
            orderByColumn,
            keepOrderEnum,
            ignoreCase,
            trimSpaces
        };

        const channel = GetRabbitMqChannel();
        await channel.assertQueue(DuplicateHandlingQueue, { durable: true });
        channel.sendToQueue(
            DuplicateHandlingQueue,
            Buffer.from(JSON.stringify(payload)),
            { persistent: true, contentType: "application/json" }
        );

        return null;
    }

    /* Turns column ids of a dataset version into their names, in the order given (duplicates dropped).
    Returns an empty list for no ids, or an error message if an id isn't a column of this version. */
    private static async ResolveKeyColumnNames(DatasetId: number, DatasetVersionId: number, ColumnIds: number[]): Promise<string[] | string> {
        if (ColumnIds.length === 0) {
            return [];
        }

        if (ColumnIds.some((id) => !Number.isInteger(id) || id <= 0)) {
            return "Key columns must be valid column ids.";
        }

        const pool = await ConnectionPool;
        const uniqueIds = Array.from(new Set(ColumnIds));

        const [columnRows] = await pool.query<ColumnNameRow[]>(
            `SELECT id, column_name
             FROM T_COLUMN
             WHERE dataset_id = ? AND dataset_version_id = ? AND id IN (?)`,
            [DatasetId, DatasetVersionId, uniqueIds]
        );

        if (columnRows.length !== uniqueIds.length) {
            return "One or more key columns were not found in this dataset version.";
        }

        // Keeps the order the user picked the columns in
        const nameById = new Map(columnRows.map((row) => [Number(row.id), row.column_name]));
        return uniqueIds.map((id) => nameById.get(id)!);
    }

    /* Returns the name of an active T_DROPDOWN value of the given type, or null if there is none. */
    private static async GetActiveDropdownName(DropdownType: DropdownTypeMaster, DropdownEnum: string): Promise<string | null> {
        if (!DropdownEnum) {
            return null;
        }

        const pool = await ConnectionPool;

        const [rows] = await pool.query<DropdownRow[]>(
            `SELECT dropdown_name
             FROM T_DROPDOWN
             WHERE dropdown_type = ? AND dropdown_enum = ? AND is_active = ?
             LIMIT 1`,
            [DropdownType, DropdownEnum, Status.Active]
        );

        return rows.length > 0 ? rows[0].dropdown_name : null;
    }
}
