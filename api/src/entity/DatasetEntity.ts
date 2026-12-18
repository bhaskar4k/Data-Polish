import { RowDataPacket } from "mysql2";

export interface DatasetRow extends RowDataPacket {
    id: number;
    dataset_uid: string;
    filename: string;
    extension: string;
    status: number;
    created_on: Date;
    uploading_time: string | number | null;
    is_processed: number;
    processing_status: number;
    processing_completed_on: Date | null;
    modified_on: Date | null;
    is_active: number;
    auto_deletion_time: string | number | null;
}

export interface DatasetItem {
    datasetUid: string;
    fileName: string;
    extension: string;
    status: number;
    uploadedOn: Date;
    uploadingTime: number | null;
    isProcessed: boolean;
    processingStatus: number;
    processingCompletedOn: Date | null;
    modifiedOn: Date | null;
    isActive: boolean;
    autoDeletionTime: number | null;
    latestVersion: number | null;
    latestVersionLabel: string | null;
    versions: DatasetVersionDetail[];
}

export interface DatasetVersionDetailRow extends RowDataPacket {
    dataset_id: number;
    version: number;
    previous_version: number | null;
    row_count: string | number | null;
    filesize: string | number | null;
    is_processed: number;
    processing_status: number;
    processing_initiated_on: Date | null;
    processing_completed_on: Date | null;
    processing_time: string | number | null;
}

export interface DatasetVersionDetail {
    version: number;
    versionLabel: string;
    previousVersion: string | null;
    rowCount: number | null;
    fileSize: number | null;
    isProcessed: boolean;
    processingStatus: number;
    processingInitiatedOn: Date | null;
    processingCompletedOn: Date | null;
    processingTime: number | null;
}

export interface DatasetPage {
    items: DatasetItem[];
    total: number;
    page: number;
    pageSize: number;
}

export interface DatasetOwnerIdRow extends RowDataPacket {
    id: number;
    created_by: number;
    is_active: number;
}

export interface DatasetVersionRow extends RowDataPacket {
    id: number;
    dataset_id: number;
    version?: number;
    is_processed: number;
    processing_status: number;
    processing_completed_on: Date | null;
    created_by?: number;
    is_active?: number;
}

export interface DatasetCountRow extends RowDataPacket {
    total: number;
}

export interface DatasetRowForProcessing extends RowDataPacket {
    id: number;
    dataset_uid: string;
    extension: string;
    created_by: number;
}


export interface DatafileMetadata {
    rowCount: number;
    columnInfo: DatafileColumnMetadata[];
}

export interface DatafileColumnMetadata {
    name: string;
    type: number;
    nullable: boolean;
    uniqueCount: number;
    nullValueCount: number;
}

export interface DatasetOwnerRow extends RowDataPacket {
    id: number;
    created_by: number;
    status: number;
    processing_status: number;
    is_processed: number;
    is_active: number;
}

export interface DatasetNameRow extends RowDataPacket {
    filename: string;
}

export interface DatasetDetailRow extends RowDataPacket {
    id: number;
    dataset_version_id: number;
    dataset_uid: string;
    filename: string;
    extension: string;
    filesize: string | number | null;
    status: number;
    initiated_on: Date;
    upload_completed_on: Date | null;
    uploading_time: string | number | null;
    row_count: string | number | null;
    is_processed: number;
    processing_status: number;
    processing_initiated_on: Date | null;
    processing_completed_on: Date | null;
    processing_time: string | number | null;
    created_by: number;
    created_on: Date;
    modified_on: Date | null;
    is_active: number;
}

export interface DatasetColumnRow extends RowDataPacket {
    id: number;
    column_name: string;
    type: number;
    nullable: number;
    unique_count: string | number;
    null_value_count: string | number;
    modified_on: Date | null;
}

export interface DatasetColumnItem {
    id: number;
    columnName: string;
    type: number;
    nullable: boolean;
    uniqueCount: number;
    nullValueCount: number;
    createdOn: Date | null;
    modifiedOn: Date | null;
}

export interface DatasetDetailItem {
    datasetUid: string;
    fileName: string;
    extension: string;
    fileSize: number | null;
    status: number;
    uploadInitiatedOn: Date;
    uploadCompletedOn: Date | null;
    uploadingTime: number | null;
    uploadedOn: Date;
    rowCount: number | null;
    isProcessed: boolean;
    processingStatus: number;
    processingInitiatedOn: Date | null;
    processingCompletedOn: Date | null;
    processingTime: number | null;
    modifiedOn: Date | null;
    isActive: boolean;
}

export interface DatasetDetailResult {
    dataset: DatasetDetailItem;
    columns: DatasetColumnItem[];
}

export interface ColumnLookupRow extends RowDataPacket {
    column_name: string;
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

// What the download endpoint will send (one CSV/Parquet file or a zip of Excel files) and its name
export interface DatasetDownloadPlan {
    isArchive: boolean;
    filePath?: string;
    folderPath?: string;
    fileName: string;
}

// Path and download name of the original uploaded file
export interface DatasetRawDownloadPlan {
    datasetUid: string;
    filePath: string;
    suggestedDownloadName: string;
}