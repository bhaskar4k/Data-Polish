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

export interface DuplicateSummaryRequest {
    datasetUid: string;
    datasetVersion: number;
    keyColumnIds: number[];
    ignoreCase: boolean;
    trimSpaces: boolean;
}

export interface DuplicateSampleGroup {
    values: Record<string, unknown>;
    count: number;
}

export interface DuplicateSummaryResult {
    totalRows: number;
    duplicateRows: number;
    removableRows: number;
    duplicateGroups: number;
    duplicatePercentage: number;
    keyColumns: string[];
    sampleGroups: DuplicateSampleGroup[];
}

export interface HandleDuplicatesRequest {
    datasetUid: string;
    datasetVersion: number;
    strategyEnum: string;
    keyColumnIds: number[];
    orderByColumnId: number | null;
    keepOrderEnum: string | null;
    ignoreCase: boolean;
    trimSpaces: boolean;
}

export interface DuplicateHandlingQueuePayload {
    datasetId: number;
    datasetUid: string;
    datasetVersion: number;
    sourceDatasetVersion: number;
    strategyEnum: string;
    keyColumns: string[];
    orderByColumn: string | null;
    keepOrderEnum: string | null;
    ignoreCase: boolean;
    trimSpaces: boolean;
}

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

