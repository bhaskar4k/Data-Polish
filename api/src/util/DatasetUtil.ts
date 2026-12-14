import path from "path";
import { Dropdown } from "../entity/CommonEntity";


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
    return path.join(path.resolve(INGEST_UPLOAD_PATH!), DatasetUid, DatasetVersion.toString(), `${UploadedFileName}.parquet`);
}


/* Returns the version label for a dataset version, e.g. "V-1". */
export function GenerateDatasetVersionLabel(DatasetVersion: number): string {
    return "Version - " + DatasetVersion.toString();
}


/* Returns dropdown items for versions 1 up to the given maximum version: id is the version number, text its label. */
export function GenerateDatasetVersionList(MaximumDatasetVersion: number): Dropdown[] {
    const VersionArray: Dropdown[] = [];

    for (let i = 1; i <= MaximumDatasetVersion; i++) {
        VersionArray.push({ id: i, text: GenerateDatasetVersionLabel(i) });
    }

    return VersionArray;
}


/* Returns the temp folder for a user's generated download files of a dataset. */
export function BuildDatasetDownloadFolderPath(UserId: number, DatasetUid: string): string {
    return path.join(path.resolve(DOWNLOAD_TEMP_PATH!), String(UserId), String(DatasetUid), "IngestedDataset");
}


/* Replaces characters that aren't allowed in file names; falls back to "dataset". */
export function SanitizeDownloadBaseName(RawName: string): string {
    const Cleaned = (RawName ?? "").trim().replace(/[\\/:*?"<>|\x00-\x1f]/g, "_");
    return Cleaned.length > 0 ? Cleaned : "dataset";
}