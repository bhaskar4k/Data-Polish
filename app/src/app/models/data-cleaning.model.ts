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
