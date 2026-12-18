import fs from "fs";
import path from "path";
import { Dropdown } from "../entity/CommonEntity";
import { DatasetDownloadPlan } from "../entity/DatasetEntity";
import { TrueFalse } from "../enum/CommonEnum";
import { StatusLabels } from "../enum/FileUploadStatus";
import { GetRabbitMqChannel } from "../config/RabbitMqConfig";
import { DatasetProcessingPayload } from "../entity/ProcessingEntity";


const RAW_UPLOAD_PATH = process.env.RAW_UPLOAD_PATH;
const INGEST_UPLOAD_PATH = process.env.INGEST_UPLOAD_PATH;
const DOWNLOAD_TEMP_PATH = process.env.DOWNLOAD_TEMP_PATH;

if (!RAW_UPLOAD_PATH) {
    throw new Error("RAW_UPLOAD_PATH is not configured in .env");
}
if (!INGEST_UPLOAD_PATH) {
    throw new Error("INGEST_UPLOAD_PATH is not configured in .env");
}
if (!DOWNLOAD_TEMP_PATH) {
    throw new Error("DOWNLOAD_TEMP_PATH is not configured in .env");
}

const UploadedFileName = process.env.UPLOAD_FILE_NAME || "UploadedFile";
const DatasetProcessingQueue = process.env.RABBITMQ_DATASET_PROCESSING_QUEUE_NAME || "DATASET_PROCESSING";


/* Returns the allowed upload extensions from .env, lower-case and starting with a dot. */
export function GetAllowedExtensions(): string[] {
    return (process.env.UPLOAD_ALLOWED_EXTENSIONS || ".xlsx,.xls,.csv,.parquet")
        .split(",")
        .map((extension) => extension.trim().toLowerCase())
        .filter(Boolean)
        .map((extension) => (extension.startsWith(".") ? extension : `.${extension}`));
}


/* Checks whether the file's extension is allowed for upload. */
export function IsSupportedFile(FileName: string): boolean {
    return GetAllowedExtensions().includes(path.extname(FileName).toLowerCase());
}


/* Returns the path of a dataset's original uploaded file. */
export function BuildRawFilePath(DatasetUid: string, Extension: string): string {
    return path.join(path.resolve(RAW_UPLOAD_PATH!), DatasetUid, `${UploadedFileName}${Extension}`);
}


/* Returns the path of a dataset's processed parquet file. */
export function BuildIngestFilePath(DatasetUid: string): string {
    return path.join(path.resolve(INGEST_UPLOAD_PATH!), DatasetUid, `${UploadedFileName}.parquet`);
}


/* Returns the path of a dataset version's processed parquet file. */
export function BuildIngestVersionedFilePath(DatasetUid: string, DatasetVersion: number): string {
    return path.join(path.resolve(INGEST_UPLOAD_PATH!), DatasetUid, `V_${DatasetVersion.toString()}.parquet`);
}


/* Returns the version label for a dataset version, e.g. "V-1". */
export function GenerateDatasetVersionLabel(DatasetVersion: number): string {
    return "Version - " + DatasetVersion.toString();
}


/* Returns one dropdown item per given version: id is the version number, text its label. */
export function GenerateDatasetVersionList(DatasetVersions: number[]): Dropdown[] {
    const VersionArray: Dropdown[] = [];

    for (const Version of DatasetVersions) {
        VersionArray.push({ id: Version, text: GenerateDatasetVersionLabel(Version) });
    }

    return VersionArray;
}


/* Returns the temp folder for a user's generated download files of one dataset version. */
export function BuildDatasetDownloadFolderPath(UserId: number, DatasetUid: string, DatasetVersion: number): string {
    return path.join(path.resolve(DOWNLOAD_TEMP_PATH!), String(UserId), String(DatasetUid), "DATASET", String(DatasetVersion));
}


/* Returns the temp folder for a user's generated download files of one dataset version's history. */
export function BuildDatasetHistoryDownloadFolderPath(UserId: number, DatasetUid: string): string {
    return path.join(path.resolve(DOWNLOAD_TEMP_PATH!), String(UserId), String(DatasetUid), "HISTORY");
}


/* Replaces characters that aren't allowed in file names; falls back to "dataset". */
export function SanitizeDownloadBaseName(RawName: string): string {
    const Cleaned = (RawName ?? "").trim().replace(/[\\/:*?"<>|\x00-\x1f]/g, "_");
    return Cleaned.length > 0 ? Cleaned : "dataset";
}

/* Returns the file name (without extension) of a processed version's download, e.g. "Sales - Version - 3". */
export function BuildProcessedDownloadBaseName(FileName: string, DatasetVersion: number): string {
    return `${SanitizeDownloadBaseName(FileName)} - ${GenerateDatasetVersionLabel(DatasetVersion)}`;
}

/* Builds what to send for a download prepared in FolderPath and saved as BaseFileName + Extension.
For .xlsx it sends the one workbook, or zips the folder when there are several chunks.
Returns null if the prepared file(s) are missing. */
export function BuildDownloadPlan(FolderPath: string, BaseFileName: string, Extension: string): DatasetDownloadPlan | null {
    if (!fs.existsSync(FolderPath)) {
        return null;
    }

    // Sends one Excel workbook directly, or all chunks as a zip
    if (Extension === ".xlsx") {
        const excelFiles = fs.readdirSync(FolderPath).filter((file) => file.toLowerCase().endsWith(".xlsx"));

        if (excelFiles.length === 0) {
            return null;
        }

        if (excelFiles.length === 1) {
            return { isArchive: false, filePath: path.join(FolderPath, excelFiles[0]), fileName: `${BaseFileName}.xlsx` };
        }

        return { isArchive: true, folderPath: FolderPath, fileName: `${BaseFileName}.zip` };
    }

    // Sends the single file of any other type
    const fileName = `${BaseFileName}${Extension}`;
    const filePath = path.join(FolderPath, fileName);

    if (!fs.existsSync(filePath)) {
        return null;
    }

    return { isArchive: false, filePath, fileName };
}

/* Builds the WHERE clause for a user's dataset list.
Always filters by owner and active state; Search also matches name, extension and status. */
export function BuildWhere(UserId: number, Search: string, IsActive: TrueFalse = TrueFalse.True): { where: string; params: any[] } {
    const clauses: string[] = ["T_DATASET.created_by = ?", "T_DATASET.is_active = ?"];
    const params: any[] = [UserId, IsActive];

    if (!Search) {
        return { where: `WHERE ${clauses.join(" AND ")}`, params };
    }

    // Escapes LIKE wildcards in the search term
    const term = Search.toLowerCase();
    const like = `%${term.replace(/[\\%_]/g, "\\$&")}%`;

    const searchClauses = ["T_DATASET.filename LIKE ?", "T_DATASET.extension LIKE ?", "CONCAT(T_DATASET.filename, T_DATASET.extension) LIKE ?"];
    const searchParams: any[] = [like, like, like];

    // Matches status labels that contain the search term
    const matchedStatuses = Object.entries(StatusLabels)
        .filter(([label]) => label.includes(term))
        .map(([, status]) => status);

    if (matchedStatuses.length > 0) {
        searchClauses.push(`T_DATASET.status IN (${matchedStatuses.map(() => "?").join(", ")})`);
        searchParams.push(...matchedStatuses);
    }

    clauses.push(`(${searchClauses.join(" OR ")})`);
    params.push(...searchParams);

    return { where: `WHERE ${clauses.join(" AND ")}`, params };
}

/* Sends a message to the dataset processing queue; the job picks the work by its actionType. */
export async function SendToDatasetProcessingQueue(Payload: DatasetProcessingPayload): Promise<void> {
    const channel = GetRabbitMqChannel();
    await channel.assertQueue(DatasetProcessingQueue, { durable: true });
    channel.sendToQueue(
        DatasetProcessingQueue,
        Buffer.from(JSON.stringify(Payload)),
        { persistent: true, contentType: "application/json" }
    );
}
