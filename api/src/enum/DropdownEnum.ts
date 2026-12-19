export enum DropdownTypeMaster {
    MissingValueReplacement = "MISSING_VALUE_REPLACEMENT",
    DuplicateHandling = "DUPLICATE_HANDLING",
    DuplicateKeepOrder = "DUPLICATE_KEEP_ORDER",
}

export enum MissingValueReplacementStrategy {
    Mean = "MEAN",
    Median = "MEDIAN",
    Mode = "MODE",
    Min = "MIN",
    Max = "MAX",
    Constant = "CONSTANT",
    ForwardFill = "FORWARD_FILL",
    BackwardFill = "BACKWARD_FILL",
}

export enum DuplicateHandlingStrategy {
    KeepFirst = "KEEP_FIRST",
    KeepLast = "KEEP_LAST",
    RemoveAll = "REMOVE_ALL",
    KeepByColumn = "KEEP_BY_COLUMN",
    FlagOnly = "FLAG_ONLY",
}

export enum DuplicateKeepOrder {
    Highest = "KEEP_HIGHEST",
    Lowest = "KEEP_LOWEST",
}
