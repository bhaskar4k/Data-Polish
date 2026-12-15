export interface DatasetItem {
    datasetUid: string;
    fileName: string;
    extension: string;
    status: number;
    uploadedOn: string;
    uploadingTime: number | null;
    isProcessed: boolean;
    processingStatus: number;
    processingCompletedOn: string | null;
    modifiedOn: string | null;
    isActive: boolean;
    autoDeletionTime: number | null;
    versions: DatasetVersionDetail[];
}

export interface DatasetVersionDetail {
    version: number;
    versionLabel: string;
    previousVersion: string | null;
    rowCount: number | null;
    fileSize: number | null;
    isProcessed: boolean;
    processingStatus: number;
    processingInitiatedOn: string | null;
    processingCompletedOn: string | null;
    processingTime: number | null;
}

export interface DatasetPage {
    items: DatasetItem[];
    total: number;
    page: number;
    pageSize: number;
}

export interface DatasetColumnItem {
    id: number;
    columnName: string;
    type: number;
    nullable: boolean;
    uniqueCount: number;
    nullValueCount: number;
    createdOn: string | null;
    modifiedOn: string | null;
}

export interface DatasetDetailItem {
    datasetUid: string;
    fileName: string;
    extension: string;
    fileSize: number | null;
    status: number;
    uploadInitiatedOn: string;
    uploadCompletedOn: string | null;
    uploadingTime: number | null;
    uploadedOn: string;
    rowCount: number | null;
    isProcessed: boolean;
    processingStatus: number;
    processingInitiatedOn: string | null;
    processingCompletedOn: string | null;
    processingTime: number | null;
    modifiedOn: string | null;
    isActive: boolean;
}

export interface DatasetDetailResult {
    dataset: DatasetDetailItem;
    columns: DatasetColumnItem[];
}

export interface DatasetPreviewColumn {
    id: number;
    columnName: string;
    type: number;
    nullable: boolean;
    uniqueCount: number;
}

export interface DatasetPreviewResult {
    datasetUid: string;
    fileName: string;
    extension: string;
    columns: DatasetPreviewColumn[];
    rows: Record<string, unknown>[];
    rowCount: number | null;
    topN: number;
}

export interface DatasetDownloadPlan {
    datasetUid: string;
    downloadedFileType: number;
    format: 'excel' | 'csv' | 'parquet';
    files: string[];
    suggestedDownloadName: string;
    isArchive: boolean;
}
