"""Builds the downloadable artifacts for a processed dataset.

CSV and Parquet are a single pass from the INGEST parquet to a sibling file in a scratch
folder. Excel is written in slices of at most 1_000_000 rows per workbook because that is
below Excel's 1,048,576 hard row cap, so a 3M-row dataset produces three full chunks plus
one tail chunk. The destination folder is wiped before every run so a previous download
never leaks into the current one.
"""

import os

from .DataReader import GetExtension, IsSupported, ReadFileAsPolarsLazyFrame, SupportedExtensions
from .FileWriter import ResetFolder
from ..dto import BaseDto, ErrorDto, SuccessDto
from ..enums import HttpStatusCode
# Imported as FileType because the exposed function's parameter is named DownloadedFileType
from ..enums import DownloadedFileType as FileType
from ..registry import expose
from ..util.ExcelWriter import WriteExcelChunks


@expose
def GenerateDownloadableIngestedDatasetFile(
    IngestDatasetFilepath: str,
    DestinationFolderpath: str,
    GeneratedFileName: str,
    DownloadedFileType: int = FileType.Excel,
) -> BaseDto:
    """Produces the files the HTTP layer will stream for a dataset download.

    DownloadedFileType is a value of the shared DownloadedFileType enum (enums/downloaded_file_type.py).
    Returns True as data once the file(s) are written inside DestinationFolderpath;
    the Node side lists that folder to decide whether to serve one file or a zip.
    """
    if not os.path.isfile(IngestDatasetFilepath):
        return ErrorDto(False, "Source dataset file not found.", HttpStatusCode.NOT_FOUND)

    if not IsSupported(IngestDatasetFilepath):
        return ErrorDto(
            False,
            f"Unsupported source file type '{GetExtension(IngestDatasetFilepath)}'. Supported: {', '.join(SupportedExtensions)}",
            HttpStatusCode.BAD_REQUEST,
        )

    if not DestinationFolderpath or not DestinationFolderpath.strip():
        return ErrorDto(False, "Destination folder path is required.", HttpStatusCode.BAD_REQUEST)

    if not GeneratedFileName or not GeneratedFileName.strip():
        return ErrorDto(False, "Generated file name is required.", HttpStatusCode.BAD_REQUEST)

    # Guard against path separators sneaking in through the generated name so the file never
    # escapes DestinationFolderpath.
    if any(Char in GeneratedFileName for Char in ("/", "\\", "..")):
        return ErrorDto(False, "Generated file name contains invalid characters.", HttpStatusCode.BAD_REQUEST)

    try:
        ResetFolder(DestinationFolderpath)
        Lazy = ReadFileAsPolarsLazyFrame(IngestDatasetFilepath)

        if DownloadedFileType == FileType.CSV:
            FileName = f"{GeneratedFileName}.csv"
            # sink_csv streams one row group at a time, which keeps memory flat for very large datasets.
            Lazy.sink_csv(os.path.join(DestinationFolderpath, FileName))

        elif DownloadedFileType == FileType.Parquet:
            FileName = f"{GeneratedFileName}.parquet"
            Lazy.sink_parquet(os.path.join(DestinationFolderpath, FileName))

        elif DownloadedFileType == FileType.Excel:
            WriteExcelChunks(Lazy, DestinationFolderpath, GeneratedFileName)

        else:
            return ErrorDto(
                False,
                f"Unknown DownloadedFileType '{DownloadedFileType}'. Expected one of: "
                + ", ".join(f"{Type.value} ({Type.name})" for Type in FileType) + ".",
                HttpStatusCode.BAD_REQUEST,
            )

    except Exception as error:  # noqa: BLE001 - propagate as a response, never as a crash
        return ErrorDto(
            False,
            f"Could not generate the download file: {error}",
            HttpStatusCode.UNPROCESSABLE_ENTITY,
        )

    return SuccessDto(True, "Download file(s) generated.", HttpStatusCode.OK)
