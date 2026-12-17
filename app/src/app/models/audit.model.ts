// One dataset history item from Audit/GetDatasetHistory; action is already the display name
export interface DatasetHistoryItem {
    action: string;
    actionMessage: string | null;
    createdOn: string;
}
