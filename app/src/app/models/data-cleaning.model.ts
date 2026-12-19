export interface MissingValueReplacementStrategyItem {
    replacementStrategyName: string;
    replacmentStrategyEnum: string;
    replacmentStrategyDescription: string;
    allowedDatatypeToBePerformedOn: number[];
}

export const MissingValueReplacementStrategyEnum = {
    Mean: 'MEAN',
    Median: 'MEDIAN',
    Mode: 'MODE',
    Min: 'MIN',
    Max: 'MAX',
    Constant: 'CONSTANT',
    ForwardFill: 'FORWARD_FILL',
    BackwardFill: 'BACKWARD_FILL',
} as const;

export interface HandleMissingValuePayload {
    datasetUid: string;
    datasetVersion: number;
    columnId: number;
    strategyEnum: string;
    constantValue: string | null;
}

export const DuplicateHandlingStrategyEnum = {
    KeepFirst: 'KEEP_FIRST',
    KeepLast: 'KEEP_LAST',
    RemoveAll: 'REMOVE_ALL',
    KeepByColumn: 'KEEP_BY_COLUMN',
    FlagOnly: 'FLAG_ONLY',
} as const;

export interface DuplicateSummaryPayload {
    datasetUid: string;
    datasetVersion: number;
    keyColumnIds: number[];
    ignoreCase: boolean;
    trimSpaces: boolean;
}

export interface HandleDuplicatesPayload {
    datasetUid: string;
    datasetVersion: number;
    strategyEnum: string;
    keyColumnIds: number[];
    orderByColumnId: number | null;
    keepOrderEnum: string | null;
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
