import { RowDataPacket } from "mysql2";
import { DatasetActionTypeCode } from "../enum/DatasetActionType";

// One T_DATASET_HISTORY row
export interface DatasetHistoryRow extends RowDataPacket {
    action_type: string;
    action_message: string | null;
    created_on: Date | string;
}

// One dataset history item as returned to the client; action is the action type's display name
export interface DatasetHistoryItem {
    action: string;
    actionTypeCode: DatasetActionTypeCode;
    actionMessage: string | null;
    createdOn: Date | string;
}

// One row of the dataset history Excel download
export interface DatasetHistoryExportRow {
    action: string;
    actionMessage: string;
    createdOn: string;
}
