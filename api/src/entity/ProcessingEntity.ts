import { RowDataPacket } from "mysql2";
import { DatasetProcessingActionType } from "../enum/DatasetActionType";

export interface DatasetProcessingPayload {
    datasetId: number;
    datasetVersion: number;
    actionType: DatasetProcessingActionType;
    sourceDatasetVersion?: number;
    columnId?: number;
    newColumnName?: string;
}

export interface QueueStatus {
    displayName: string;
    inQueue: number;
    processing: number;
    maxParallel: number;
}

// Row count of one dataset version
export interface VersionRowCountRow extends RowDataPacket {
    row_count: number | null;
}