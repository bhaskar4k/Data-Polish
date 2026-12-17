import { ConnectionPool } from "../data-access-layer/database";
import {
    MissingValueReplacementStrategyItem,
    HandleMissingValueRequest,
    MissingValueHandlingQueuePayload,
    DatasetUidRow,
    ColumnByIdRow
} from "../entity/DataCleaningEntity";
import { DropdownRow } from "../entity/CommonEntity";
import { DataType, NUMERIC_TYPES, ORDERED_TYPES, ANY_SCALAR_TYPES } from "../enum/DataType";
import { DropdownTypeMaster, MissingValueReplacementStrategy } from "../enum/DropdownEnum";
import { DatasetProcessingStatus } from "../enum/DatasetProcessingStatus";
import { Status, TrueFalse } from "../enum/CommonEnum";
import { CommonBusiness } from "./CommonBusiness";
import { GetRabbitMqChannel } from "../config/RabbitMqConfig";

const MissingValueHandlingQueue = process.env.RABBITMQ_MISSING_VALUE_HANDLING_QUEUE_NAME || "MISSING_VALUE_HANDLING";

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
    /* Returns the active missing-value replacement strategies from T_DROPDOWN,
    each with the column data types it can be applied to. */
    static async DoGetMissingValueReplacementStrategies(): Promise<MissingValueReplacementStrategyItem[]> {
        const strategies = await CommonBusiness.GetDropdownList(DropdownTypeMaster.MissingValueReplacement);

        // Maps each dropdown value to a strategy item; the dropdown id is the strategy enum
        return strategies.map(strategy => {
            const key = String(strategy.id) as MissingValueReplacementStrategy;
            return {
                replacementStrategyName: strategy.text,
                replacmentStrategyEnum: key,
                replacmentStrategyDescription: strategy.hoverText ?? "",
                allowedDatatypeToBePerformedOn: ALLOWED_DATATYPES_BY_STRATEGY[key] ?? []
            };
        });
    }

    /* Validates a missing-value handling request and queues it for the worker.
    Marks the dataset IN_QUEUE. Returns an error message, or null on success. */
    static async DoHandleMissingValue(UserId: number, Request: HandleMissingValueRequest): Promise<string | null> {
        const datasetUid = (Request?.datasetUid ?? "").trim();
        const columnId = Number(Request?.columnId);
        const strategyEnumRaw = (Request?.strategyEnum ?? "").trim();
        const constantValueRaw = Request?.constantValue ?? null;

        const datasetIdOrError = await CommonBusiness.ResolveDatasetOwnership(datasetUid, UserId, Status.Active);
        if (typeof datasetIdOrError === "string") {
            return datasetIdOrError;
        }

        if (!Number.isFinite(columnId) || columnId <= 0) {
            return "A valid column is required.";
        }

        if (strategyEnumRaw === "") {
            return "A valid replacement strategy is required.";
        }

        const pool = await ConnectionPool;

        // Checks the dataset is processed and not already queued
        const [datasetRows] = await pool.query<DatasetUidRow[]>(
            `SELECT id, dataset_uid, created_by, is_processed, processing_status
             FROM T_DATASET
             WHERE dataset_uid = ?
             LIMIT 1`,
            [datasetUid]
        );

        const dataset = datasetRows[0];

        if (dataset.is_processed !== TrueFalse.True) {
            return "Dataset has not been processed yet.";
        }

        if (dataset.processing_status === DatasetProcessingStatus.IN_QUEUE
            || dataset.processing_status === DatasetProcessingStatus.PROCESSING) {
            return "Dataset is already queued or being processed.";
        }

        // Checks the column exists and is nullable
        const [columnRows] = await pool.query<ColumnByIdRow[]>(
            `SELECT id, dataset_id, column_name, type, nullable
             FROM T_COLUMN
             WHERE id = ? AND dataset_id = ?
             LIMIT 1`,
            [columnId, dataset.id]
        );

        if (columnRows.length === 0) {
            return "Column not found for this dataset.";
        }

        const column = columnRows[0];

        if (column.nullable !== TrueFalse.True) {
            return "Column is not nullable; nothing to clean.";
        }

        // Checks the strategy is active and fits the column's data type
        const [strategyRows] = await pool.query<DropdownRow[]>(
            `SELECT dropdown_enum
             FROM T_DROPDOWN
             WHERE dropdown_type = ? AND dropdown_enum = ? AND is_active = ?
             LIMIT 1`,
            [DropdownTypeMaster.MissingValueReplacement, strategyEnumRaw, Status.Active]
        );

        if (strategyRows.length === 0) {
            return "Replacement strategy not found or inactive.";
        }

        const strategyEnum = strategyEnumRaw as MissingValueReplacementStrategy;
        const allowed = ALLOWED_DATATYPES_BY_STRATEGY[strategyEnum] ?? [];

        if (!allowed.includes(column.type as DataType)) {
            return "The selected strategy is not applicable to this column's data type.";
        }

        // Constant strategy needs a non-empty value
        let constantValue: string | null = null;

        if (strategyEnum === MissingValueReplacementStrategy.Constant) {
            constantValue = (constantValueRaw ?? "").toString();

            if (constantValue.trim() === "") {
                return "A constant value is required for the Constant strategy.";
            }
        }

        // Sends the job to RabbitMQ
        const payload: MissingValueHandlingQueuePayload = {
            datasetId: Number(dataset.id),
            datasetUid: dataset.dataset_uid,
            columnId: Number(column.id),
            columnName: column.column_name,
            columnType: column.type,
            strategyEnum: strategyEnum,
            constantValue
        };

        const channel = GetRabbitMqChannel();
        await channel.assertQueue(MissingValueHandlingQueue, { durable: true });
        channel.sendToQueue(
            MissingValueHandlingQueue,
            Buffer.from(JSON.stringify(payload)),
            { persistent: true, contentType: "application/json" }
        );

        // Marks the dataset IN_QUEUE and clears timings from the previous run
        await pool.execute(
            `UPDATE T_DATASET
             SET is_processed = ?,
                 processing_status = ?,
                 processing_initiated_on = NULL,
                 processing_completed_on = NULL,
                 processing_time = NULL
             WHERE id = ?`,
            [TrueFalse.False, DatasetProcessingStatus.IN_QUEUE, dataset.id]
        );

        return null;
    }
}
