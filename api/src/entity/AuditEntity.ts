import { RowDataPacket } from "mysql2";

// One T_DATASET_HISTORY row
export interface DatasetHistoryRow extends RowDataPacket {
    id: number;
    action_type: string;
    action_message: string | null;
    created_on: Date | string;
}

// One dataset history item as returned to the client
export interface DatasetHistoryItem {
    id: number;
    actionType: string;
    actionMessage: string | null;
    createdOn: Date | string;
}
