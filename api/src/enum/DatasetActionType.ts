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

// Code of each kind of history event; the app uses it as the badge class, so keep the values in step with the app's styles
export enum DatasetActionTypeCode {
    Upload = "upload",
    Start = "start_code",
    EndWithSuccess = "end_with_success_code",
    EndWithFail = "end_with_fail_code",
    QueueingAnProcess = "queueing_an_process",
}

// Event code of each DatasetActionType; any type not listed here is QueueingAnProcess
export const DatasetActionTypeCodeMap: Partial<Record<DatasetActionType, DatasetActionTypeCode>> = {
    [DatasetActionType.UPLOADING]: DatasetActionTypeCode.Upload,
    [DatasetActionType.DATASET_PROCESSING_STARTED]: DatasetActionTypeCode.Start,
    [DatasetActionType.DATASET_PROCESSING_COMPLETED]: DatasetActionTypeCode.EndWithSuccess,
    [DatasetActionType.DATASET_PROCESSING_FAILED]: DatasetActionTypeCode.EndWithFail,
};

export enum DatasetProcessingActionType {
    RAW_TO_INGESTION_PROCESSING = "RAW_TO_INGESTION_PROCESSING",
    COLUMN_RENAMING = "COLUMN_RENAMING",
    COLUMN_DELETION = "COLUMN_DELETION",
}