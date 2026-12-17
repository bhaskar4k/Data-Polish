import { ConnectionPool } from "../data-access-layer/database";
import { DatasetHistoryItem, DatasetHistoryRow } from "../entity/AuditEntity";
import { Status } from "../enum/CommonEnum";
import { CommonBusiness } from "./CommonBusiness";


export class AuditBusiness {
    /* Returns the active T_DATASET_HISTORY rows of a dataset the user owns, newest first.
    Returns an error message if the dataset can't be used. */
    static async GetDatasetHistory(UserId: number, DatasetUid: string): Promise<DatasetHistoryItem[] | string> {
        const datasetIdOrError = await CommonBusiness.ResolveDatasetOwnership(DatasetUid, UserId, Status.Active);
        if (typeof datasetIdOrError === "string") {
            return datasetIdOrError;
        }

        const pool = await ConnectionPool;

        // Reads the dataset's history rows
        const [rows] = await pool.query<DatasetHistoryRow[]>(
            `SELECT id, action_type, action_message, created_on
             FROM T_DATASET_HISTORY
             WHERE dataset_id = ? AND is_active = ?
             ORDER BY created_on DESC, id DESC`,
            [datasetIdOrError, Status.Active]
        );

        return rows.map((row) => ({
            id: Number(row.id),
            actionType: row.action_type,
            actionMessage: row.action_message,
            createdOn: row.created_on
        }));
    }
}
