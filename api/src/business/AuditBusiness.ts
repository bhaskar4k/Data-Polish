import { ConnectionPool } from "../data-access-layer/database";
import { DatasetHistoryItem, DatasetHistoryRow } from "../entity/AuditEntity";
import { Status } from "../enum/CommonEnum";
import { DatasetActionType, DatasetActionTypeCode, DatasetActionTypeCodeMap, DatasetActionTypeLabel } from "../enum/DatasetActionType";
import { CommonBusiness } from "./CommonBusiness";


export class AuditBusiness {
    /* Returns the active T_DATASET_HISTORY rows of a dataset the user owns, with each action type's display name and event code.
    Returns an error message if the dataset can't be used. */
    static async GetDatasetHistory(UserId: number, DatasetUid: string): Promise<DatasetHistoryItem[] | string> {
        const datasetIdOrError = await CommonBusiness.ResolveDatasetOwnership(DatasetUid, UserId, Status.Active);
        if (typeof datasetIdOrError === "string") {
            return datasetIdOrError;
        }

        const pool = await ConnectionPool;

        // Reads the dataset's history rows
        const [rows] = await pool.query<DatasetHistoryRow[]>(
            `SELECT action_type, action_message, created_on
             FROM T_DATASET_HISTORY
             WHERE dataset_id = ? AND is_active = ?`,
            [datasetIdOrError, Status.Active]
        );

        // Maps each row to an item; an unknown action type is shown as stored
        return rows.map((row) => {
            const actionType = row.action_type as DatasetActionType;
            return {
                action: DatasetActionTypeLabel[actionType] ?? row.action_type,
                action_type_code: DatasetActionTypeCodeMap[actionType] ?? DatasetActionTypeCode.QueueingAnProcess,
                actionMessage: row.action_message,
                createdOn: row.created_on
            };
        });
    }
}
