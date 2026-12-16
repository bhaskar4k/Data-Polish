import { UNLIMITED_BYTES } from '../constants/commonConsts';
import { BYTE_UNIT_DIVISORS, BYTE_UNITS_DESC, ByteUnit } from '../enums/byte-unit.enum';
import {
    EXTENSION_TYPE_MAP,
    FILE_TYPE_ICON_MAP,
    FileIcon,
    FileType,
    MIME_TYPE_MAP
} from '../enums/file-type.enum';


export function GetFileType(
    contentType: string | null | undefined
): FileType {

    if (!contentType) {
        return FileType.UNKNOWN;
    }

    const mimeType = contentType
        .split(';')[0]
        .trim()
        .toLowerCase();

    // Exact MIME type match
    if (MIME_TYPE_MAP[mimeType]) {
        return MIME_TYPE_MAP[mimeType];
    }

    // Generic MIME type detection
    return GetGenericFileType(mimeType);
}


function GetGenericFileType(mimeType: string): FileType {

    if (mimeType.startsWith('image/')) {
        return FileType.IMAGE;
    }

    if (mimeType.startsWith('video/')) {
        return FileType.VIDEO;
    }

    if (mimeType.startsWith('audio/')) {
        return FileType.AUDIO;
    }

    if (mimeType.startsWith('font/')) {
        return FileType.FONT;
    }

    if (mimeType.startsWith('text/')) {
        return FileType.TEXT;
    }

    return FileType.UNKNOWN;
}


export function GetFileIcon(
    contentType: string | null | undefined
): FileIcon {

    const fileType = GetFileType(contentType);

    return FILE_TYPE_ICON_MAP[fileType]
        ?? FILE_TYPE_ICON_MAP[FileType.UNKNOWN];
}


export function GetFileIconByExtension(
    extension: string | null | undefined
): FileIcon {

    if (!extension) {
        return FILE_TYPE_ICON_MAP[FileType.UNKNOWN];
    }

    const key = (extension.startsWith('.') ? extension : '.' + extension).toLowerCase();
    const fileType = EXTENSION_TYPE_MAP[key] ?? FileType.UNKNOWN;

    return FILE_TYPE_ICON_MAP[fileType];
}


export function GetReadableFileSize(
    bytes: number | null | undefined,
    decimals: number = 2
): string {

    if (bytes === null || bytes === undefined || isNaN(bytes)) {
        return '0 Bytes';
    }

    if (bytes === 0) {
        return '0 Bytes';
    }

    const k = 1024;

    const units = [
        'Bytes',
        'KB',
        'MB',
        'GB',
        'TB',
        'PB',
        'EB',
        'ZB',
        'YB'
    ];

    const index = Math.floor(Math.log(bytes) / Math.log(k));

    const size = bytes / Math.pow(k, index);

    return `${parseFloat(size.toFixed(decimals))} ${units[index]}`;
}


export function FormatBytes(bytes: string | null | undefined): string {
    if (bytes === null || bytes === undefined || bytes === '') {
        return '-';
    }

    let value: bigint;
    try {
        value = BigInt(bytes);
    } catch {
        return '-';
    }

    if (value <= 0n) {
        return `0 ${ByteUnit.BYTE}`;
    }

    if (value >= UNLIMITED_BYTES) {
        return 'Unlimited';
    }

    for (const unit of BYTE_UNITS_DESC) {
        const divisor = BYTE_UNIT_DIVISORS[unit];
        if (value >= divisor) {
            if (unit === ByteUnit.BYTE) {
                return `${value.toString()} ${ByteUnit.BYTE}${value === 1n ? '' : 's'}`;
            }
            // Convert via toString to keep the integer part exact, then divide with Number
            // for the fractional tail. Any value small enough to fall into this branch is
            // well under Number.MAX_SAFE_INTEGER.
            const whole = Number(value / divisor);
            const remainder = Number(value % divisor) / Number(divisor);
            const amount = (whole + remainder).toFixed(6);
            return `${parseFloat(amount)} ${unit}`;
        }
    }

    return `${value.toString()} ${ByteUnit.BYTE}`;
}