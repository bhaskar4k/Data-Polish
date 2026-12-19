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

// What the client sends to count a version's duplicates; empty keyColumnIds means every column
export interface DuplicateSummaryRequest {
    datasetUid: string;
    datasetVersion: number;
    keyColumnIds: number[];
    ignoreCase: boolean;
    trimSpaces: boolean;
}

// One of the largest duplicate groups: its key values and how many rows share them
export interface DuplicateSampleGroup {
    values: Record<string, unknown>;
    count: number;
}

// What Python's GetDuplicateSummary returns, sent to the client as is
export interface DuplicateSummaryResult {
    totalRows: number;
    duplicateRows: number;
    removableRows: number;
    duplicateGroups: number;
    duplicatePercentage: number;
    keyColumns: string[];
    sampleGroups: DuplicateSampleGroup[];
}

// One column name of a dataset version
export interface ColumnNameRow extends RowDataPacket {
    id: number;
    column_name: string;
}

export interface ColumnByIdRow extends RowDataPacket {
    id: number;
    dataset_id: number;
    column_name: string;
    type: number;
    nullable: number;
}

