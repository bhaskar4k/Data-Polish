// One dataset history item from Audit/GetDatasetHistory; action is already the display name,
// actionTypeCode is the event's badge class (upload, start_code, end_with_success_code, end_with_fail_code, queueing_an_process)
export interface DatasetHistoryItem {
    action: string;
    actionTypeCode: string;
    actionMessage: string | null;
    createdOn: string;
}
