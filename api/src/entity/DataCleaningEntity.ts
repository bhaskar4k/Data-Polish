import { RowDataPacket } from "mysql2";
import { DataType } from "../enum/DataType";

export interface MissingValueReplacementStrategyItem {
    replacementStrategyName: string;
    replacmentStrategyEnum: string;
    replacmentStrategyDescription: string;
    allowedDatatypeToBePerformedOn: DataType[];
}

export interface HandleMissingValueRequest {
    datasetUid: string;
    datasetVersion: number;
    columnId: number;
    strategyEnum: string;
    constantValue: string | null;
}

export interface MissingValueHandlingQueuePayload {
    datasetId: number;
    datasetUid: string;
    datasetVersion: number;
    sourceDatasetVersion: number;
    columnId: number;
    columnName: string;
    columnType: number;
    strategyEnum: string;
    constantValue: string | null;
}

export interface ColumnByIdRow extends RowDataPacket {
    id: number;
    dataset_id: number;
    column_name: string;
    type: number;
    nullable: number;
}

export interface ColumnMetadata {
    type: number;
    nullable: boolean;
    uniqueCount: number;
    nullValueCount: number;
}

export interface HandleMissingValuePythonResponse {
    filePath: string;
    columnName: string;
    strategy: string;
    backupPath: string;
    columnMetadata: ColumnMetadata;
}