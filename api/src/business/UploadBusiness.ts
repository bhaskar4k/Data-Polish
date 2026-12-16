import fs from "fs/promises";
import path from "path";
import { ResultSetHeader } from "mysql2";
import { v7 as uuidv7, validate as IsValidUuid } from "uuid";
import { RedisCaching } from "../caching/RedisCaching";
import { ConnectionPool } from "../data-access-layer/database";
import { FileUploadStatus } from "../enum/FileUploadStatus";
import { DatasetProcessingStatus } from "../enum/DatasetProcessingStatus";
import { TrueFalse } from "../enum/CommonEnum";
import { BuildRawFilePath, GetAllowedExtensions } from "../util/DatasetUtil";
import { Logger } from "../log/Logger";
import { UploadInitiateResult, UploadSession } from "../entity/UploadEntity";
import { DatasetActionType } from "../enum/DatasetActionType";
import { DatasetOwnerIdRow } from "../entity/DatasetHistoryEntity";
import { DatasetBusiness } from "./DatasetBusiness";


export const ChunkSize = (Number(process.env.UPLOAD_CHUNK_SIZE_MB) || 8) * 1024 * 1024;

const UploadSessionTtlSeconds = Number(process.env.UPLOAD_SESSION_TTL_SECONDS) || 24 * 60 * 60;


/* Returns the Redis key of an upload session. */
function SessionKey(UploadId: string): string {
    return `UPLOAD-${UploadId}`;
}

/* Returns the Redis key of the set of received chunk numbers. */
function ChunksKey(UploadId: string): string {
    return `UPLOAD-${UploadId}-CHUNKS`;
}

/* Returns the upload session from Redis if it exists and belongs to the user; otherwise null. */
async function GetSession(UploadId: string, UserId: string): Promise<UploadSession | null> {
    if (!IsValidUuid(UploadId)) {
        return null;
    }

    const raw = await RedisCaching.Get(SessionKey(UploadId));

    if (!raw) {
        return null;
    }

    const session: UploadSession = JSON.parse(raw);

    return session.userId === UserId ? session : null;
}


export class UploadBusiness {
    /* Starts a chunked upload: creates the dataset row, charges the user's quota,
    creates an empty file of the full size and stores the upload session in Redis. */
    static async DoInitiate(UserId: string, FileName: string, FileSize: number): Promise<UploadInitiateResult | null> {
        const extension = path.extname(FileName).toLowerCase();
        const uploadId = uuidv7();
        const totalChunks = Math.ceil(FileSize / ChunkSize);

        // Dataset row, quota update and history row are saved in one transaction
        const pool = await ConnectionPool;
        const connection = await pool.getConnection();

        try {
            await connection.beginTransaction();

            const [insertResult] = await connection.execute<ResultSetHeader>(
                `INSERT INTO T_DATASET
                    (dataset_uid, filename, extension, status, created_by, initiated_on)
                 VALUES (?, ?, ?, ?, ?, NOW(3))`,
                [uploadId, path.parse(FileName).name, extension, FileUploadStatus.INIT, Number(UserId)]
            );

            const [quotaResult] = await connection.execute<ResultSetHeader>(
                `UPDATE T_USER_STORAGE
                 SET used_storage = used_storage + ?
                 WHERE user_id = ?`,
                [FileSize, Number(UserId)]
            );

            if (quotaResult.affectedRows === 0) {
                // Missing quota row: logs it and continues the upload
                await Logger.Info(`User ${UserId} has no T_USER_STORAGE row; used_storage not updated.`, UserId);
            }

            const datasetId = insertResult.insertId;

            await DatasetBusiness.InsertIntoDatasetHistory(
                connection,
                datasetId,
                DatasetActionType.UPLOADING,
                "Dataset upload initiated."
            );

            await connection.commit();
        } catch (error) {
            await connection.rollback();
            throw error;
        } finally {
            connection.release();
        }

        // Creates an empty file of the full size so chunks can be written at any offset
        const filePath = BuildRawFilePath(uploadId, extension);
        await fs.mkdir(path.dirname(filePath), { recursive: true });

        const handle = await fs.open(filePath, "w");
        try {
            await handle.truncate(FileSize);
        } finally {
            await handle.close();
        }

        // Saves the upload session in Redis
        const session: UploadSession = { userId: UserId, extension, fileSize: FileSize, chunkSize: ChunkSize, totalChunks };

        await RedisCaching.Add(SessionKey(uploadId), JSON.stringify(session), UploadSessionTtlSeconds);

        await Logger.Info(`Upload initiated: ${uploadId} (${path.parse(FileName).name}${extension}, ${FileSize} bytes, ${totalChunks} chunks).`, UserId);

        return { uploadId, chunkSize: ChunkSize, totalChunks };
    }


    /* Writes one chunk into the file at its offset and records it as received.
    Returns an error message, or null when the chunk was written. */
    static async DoUploadChunk(UserId: string, UploadId: string, Index: number, Data: Buffer): Promise<string | null> {
        const session = await GetSession(UploadId, UserId);

        if (!session) {
            return "Upload session not found or expired.";
        }

        if (!Number.isInteger(Index) || Index < 0 || Index >= session.totalChunks) {
            return "Invalid chunk index.";
        }

        // Checks the chunk size (the last chunk may be smaller)
        const offset = Index * session.chunkSize;
        const expectedLength = Math.min(session.chunkSize, session.fileSize - offset);

        if (Data.length !== expectedLength) {
            return `Invalid chunk size. Expected ${expectedLength} bytes.`;
        }

        const handle = await fs.open(BuildRawFilePath(UploadId, session.extension), "r+");
        try {
            await handle.write(Data, 0, Data.length, offset);
        } finally {
            await handle.close();
        }

        await RedisCaching.AddToSet(ChunksKey(UploadId), String(Index), UploadSessionTtlSeconds);

        // Moves the dataset from INIT to UPLOADING on the first chunk
        const pool = await ConnectionPool;
        await pool.execute(
            `UPDATE T_DATASET SET status = ? WHERE dataset_uid = ? AND status = ?`,
            [FileUploadStatus.UPLOADING, UploadId, FileUploadStatus.INIT]
        );

        return null;
    }


    /* Finishes an upload once every chunk has arrived and the file size matches.
    Returns an error message, or null when the upload is complete. */
    static async DoComplete(UserId: string, UploadId: string): Promise<string | null> {
        const session = await GetSession(UploadId, UserId);

        if (!session) {
            return "Upload session not found or expired.";
        }

        // Checks that all chunks arrived and the file size matches
        const received = await RedisCaching.CountSet(ChunksKey(UploadId));

        if (received !== session.totalChunks) {
            return `Upload incomplete. Received ${received} of ${session.totalChunks} chunks.`;
        }

        const stat = await fs.stat(BuildRawFilePath(UploadId, session.extension));

        if (stat.size !== session.fileSize) {
            return "Uploaded file size does not match.";
        }

        const pool = await ConnectionPool;

        // Looks up the dataset id for the version and history rows
        const [ownerRows] = await pool.query<DatasetOwnerIdRow[]>(
            `SELECT id, created_by, is_active
             FROM T_DATASET
             WHERE dataset_uid = ?
             LIMIT 1`,
            [UploadId]
        );

        if (ownerRows.length === 0) {
            return "Dataset not found.";
        }

        const dataset = ownerRows[0];

        // Takes the first version from the version counter
        const newVersion = await DatasetBusiness.GetNextDatasetVersion(pool, dataset.id, dataset.created_by);

        const connection = await pool.getConnection();

        try {
            await connection.beginTransaction();

            // Marks the upload as completed
            const [updateResult] = await connection.execute<ResultSetHeader>(
                `UPDATE T_DATASET
                 SET status = ?,
                    upload_completed_on = NOW(3),
                    uploading_time = TIMESTAMPDIFF(MICROSECOND, initiated_on, NOW(3)) DIV 1000
                 WHERE dataset_uid = ?`,
                [FileUploadStatus.COMPLETED, UploadId]
            );

            if (updateResult.affectedRows === 0) {
                await connection.rollback();
                return "Dataset not found.";
            }

            // Adds the first version of the dataset, not processed yet (row count is set when processing runs)
            await connection.execute(
                `INSERT INTO T_DATASET_VERSION
                    (dataset_id, version, supersedes_id,
                     is_processed, processing_status, processing_initiated_on,
                     processing_completed_on, processing_time, created_by)
                 VALUES (?, ?, NULL, ?, ?, NULL, NULL, NULL, ?)`,
                [dataset.id, newVersion, TrueFalse.False, DatasetProcessingStatus.NOT_INITIATED, dataset.created_by]
            );

            await DatasetBusiness.InsertIntoDatasetHistory(
                connection,
                dataset.id,
                DatasetActionType.UPLOADING,
                "Dataset upload completed."
            );

            await connection.commit();
        } catch (error) {
            await connection.rollback();
            throw error;
        } finally {
            connection.release();
        }

        // Removes the upload session from Redis
        await RedisCaching.Delete([SessionKey(UploadId), ChunksKey(UploadId)]);

        await Logger.Info(`Upload completed: ${UploadId} (${session.fileSize} bytes).`, UserId);

        return null;
    }
}
