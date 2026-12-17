import { ConnectionPool } from "../data-access-layer/database";
import {
    MissingValueReplacementStrategyItem,
    MissingValueReplacementStrategyRow,
    HandleMissingValueRequest,
    MissingValueHandlingQueuePayload,
    DatasetUidRow,
    ColumnByIdRow,
    StrategyByIdRow
} from "../entity/DataCleaningEntity";
import { DataType, NUMERIC_TYPES, ORDERED_TYPES, ANY_SCALAR_TYPES } from "../enum/DataType";
import { MissingValueReplacementStrategy } from "../enum/DropdownEnum";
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
    /* Returns the active missing-value replacement strategies,
    each with the column data types it can be applied to. */
    static async DoGetMissingValueReplacementStrategies(): Promise<MissingValueReplacementStrategyItem[]> {
        const pool = await ConnectionPool;

        const [rows] = await pool.query<MissingValueReplacementStrategyRow[]>(`
            SELECT id,
                   replacement_strategy_name,
                   replacment_strategy_enum,
                   replacment_strategy_description,
                   is_active
            FROM t_missing_value_replacement_strategy_master
            WHERE is_active = 1
            ORDER BY id ASC
        `);

        return rows.map(row => {
            const key = row.replacment_strategy_enum as MissingValueReplacementStrategy;
            return {
                id: row.id,
                replacementStrategyName: row.replacement_strategy_name,
                replacmentStrategyEnum: row.replacment_strategy_enum,
                replacmentStrategyDescription: row.replacment_strategy_description,
                isActive: row.is_active,
                allowedDatatypeToBePerformedOn: ALLOWED_DATATYPES_BY_STRATEGY[key] ?? []
            };
        });
    }

    /* Validates a missing-value handling request and queues it for the worker.
    Marks the dataset IN_QUEUE. Returns an error message, or null on success. */
    static async DoHandleMissingValue(UserId: number, Request: HandleMissingValueRequest): Promise<string | null> {
        const datasetUid = (Request?.datasetUid ?? "").trim();
        const columnId = Number(Request?.columnId);
        const strategyId = Number(Request?.strategyId);
        const constantValueRaw = Request?.constantValue ?? null;

        const datasetIdOrError = await CommonBusiness.ResolveDatasetOwnership(datasetUid, UserId, Status.Active);
        if (typeof datasetIdOrError === "string") {
            return datasetIdOrError;
        }

        if (!Number.isFinite(columnId) || columnId <= 0) {
            return "A valid column is required.";
        }

        if (!Number.isFinite(strategyId) || strategyId <= 0) {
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
        const [strategyRows] = await pool.query<StrategyByIdRow[]>(
            `SELECT id, replacment_strategy_enum, is_active
             FROM t_missing_value_replacement_strategy_master
             WHERE id = ?
             LIMIT 1`,
            [strategyId]
        );

        if (strategyRows.length === 0 || strategyRows[0].is_active !== TrueFalse.True) {
            return "Replacement strategy not found or inactive.";
        }

        const strategyEnum = strategyRows[0].replacment_strategy_enum as MissingValueReplacementStrategy;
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
