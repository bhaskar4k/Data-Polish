export enum DatasetActionType {
    UPLOADING = "UPLOADING",
    DATASET_PROCESSING_QUEUED = "DATASET_PROCESSING_QUEUED",
    DATASET_PROCESSING_STARTED = "DATASET_PROCESSING_STARTED",
    DATASET_PROCESSING_COMPLETED = "DATASET_PROCESSING_COMPLETED",
    DATASET_PROCESSING_FAILED = "DATASET_PROCESSING_FAILED",
    DATASET_RENAMING = "DATASET_RENAMING",
    COLUMN_RENAMING = "COLUMN_RENAMING",
    COLUMN_DELETION = "COLUMN_DELETION",
    DATASET_DELETION = "DATASET_DELETION",
    DATASET_RESTORATION = "DATASET_RESTORATION",
    DATASET_VERSION_DELETION = "DATASET_VERSION_DELETION",
    MISSING_VALUE_HANDLING = "MISSING_VALUE_HANDLING",
    DUPLICATE_HANDLING = "DUPLICATE_HANDLING",
}

// Display name of each DatasetActionType, shown in the dataset history
export const DatasetActionTypeLabel: Record<DatasetActionType, string> = {
    [DatasetActionType.UPLOADING]: "Uploading",
    [DatasetActionType.DATASET_PROCESSING_QUEUED]: "Processing Queued",
    [DatasetActionType.DATASET_PROCESSING_STARTED]: "Processing Started",
    [DatasetActionType.DATASET_PROCESSING_COMPLETED]: "Processing Completed",
    [DatasetActionType.DATASET_PROCESSING_FAILED]: "Processing Failed",
    [DatasetActionType.DATASET_RENAMING]: "Dataset Renaming",
    [DatasetActionType.COLUMN_RENAMING]: "Column Renaming",
    [DatasetActionType.COLUMN_DELETION]: "Column Deletion",
    [DatasetActionType.DATASET_DELETION]: "Dataset Deletion",
    [DatasetActionType.DATASET_RESTORATION]: "Dataset Restoration",
    [DatasetActionType.DATASET_VERSION_DELETION]: "Version Deletion",
    [DatasetActionType.MISSING_VALUE_HANDLING]: "Missing Value Handling",
    [DatasetActionType.DUPLICATE_HANDLING]: "Duplicate Handling",
};

export enum DatasetProcessingActionType {
    RAW_TO_INGESTION_PROCESSING = "RAW_TO_INGESTION_PROCESSING",
    COLUMN_RENAMING = "COLUMN_RENAMING",
    COLUMN_DELETION = "COLUMN_DELETION",
}