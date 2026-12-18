"""Builds the downloadable artifacts for a processed dataset.

CSV and Parquet are a single pass from the INGEST parquet to a sibling file in a scratch
folder. Excel is written in slices of at most 1_000_000 rows per workbook because that is
below Excel's 1,048,576 hard row cap, so a 3M-row dataset produces three full chunks plus
one tail chunk. The destination folder is wiped before every run so a previous download
never leaks into the current one.

GenerateDownloadableExcelFile writes any list of rows (e.g. a dataset's history) to Excel the same way.
"""

import os
from typing import Any

import polars as pl

from .DataReader import GetExtension, IsSupported, ReadFileAsPolarsLazyFrame, SupportedExtensions
from .FileWriter import ResetFolder, SaveLazyFrameAsCsv, SaveLazyFrameAsParquet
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
            SaveLazyFrameAsCsv(Lazy, os.path.join(DestinationFolderpath, FileName))

        elif DownloadedFileType == FileType.Parquet:
            FileName = f"{GeneratedFileName}.parquet"
            SaveLazyFrameAsParquet(Lazy, os.path.join(DestinationFolderpath, FileName))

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


@expose
def GenerateDownloadableExcelFile(
    GeneratedColumnInfo: list[dict[str, str]],
    GeneratedRowInfo: list[dict[str, Any]],
    GeneratedFolderPath: str,
    GeneratedFileName: str,
) -> BaseDto:
    """Writes any list of rows to Excel file(s) in GeneratedFolderPath.

    GeneratedRowInfo is a list of objects (one per row). GeneratedColumnInfo has one entry per row
    property: { dataframe_column_name, renamed_column_name }. The columns are kept in that order and
    renamed to renamed_column_name, then written in 1,000,000-row chunks by WriteExcelChunks.
    Returns True as data once the file(s) are written.
    """
    if not GeneratedColumnInfo:
        return ErrorDto(False, "Column info is required.", HttpStatusCode.BAD_REQUEST)

    if not GeneratedFolderPath or not GeneratedFolderPath.strip():
        return ErrorDto(False, "Destination folder path is required.", HttpStatusCode.BAD_REQUEST)

    if not GeneratedFileName or not GeneratedFileName.strip():
        return ErrorDto(False, "Generated file name is required.", HttpStatusCode.BAD_REQUEST)

    # Guard against path separators sneaking in through the generated name so the file never
    # escapes GeneratedFolderPath.
    if any(Char in GeneratedFileName for Char in ("/", "\\", "..")):
        return ErrorDto(False, "Generated file name contains invalid characters.", HttpStatusCode.BAD_REQUEST)

    SourceColumns = [Column.get("dataframe_column_name", "") for Column in GeneratedColumnInfo]
    RenamedColumns = [Column.get("renamed_column_name", "") for Column in GeneratedColumnInfo]

    if any(not Name for Name in SourceColumns) or any(not Name for Name in RenamedColumns):
        return ErrorDto(False, "Every column needs a dataframe_column_name and a renamed_column_name.", HttpStatusCode.BAD_REQUEST)

    try:
        ResetFolder(GeneratedFolderPath)

        # Builds the dataframe from the rows; with no rows the columns still exist so the sheet gets its headers
        Frame = pl.DataFrame(GeneratedRowInfo or [], schema=SourceColumns if not GeneratedRowInfo else None)

        Missing = [Name for Name in SourceColumns if Name not in Frame.columns]
        if Missing:
            return ErrorDto(False, f"Rows have no column(s): {', '.join(Missing)}.", HttpStatusCode.BAD_REQUEST)

        # Keeps only the listed columns, in their order, then renames them for the sheet headers
        Frame = Frame.select(SourceColumns).rename(dict(zip(SourceColumns, RenamedColumns)))

        WriteExcelChunks(Frame.lazy(), GeneratedFolderPath, GeneratedFileName)

    except Exception as error:  # noqa: BLE001 - propagate as a response, never as a crash
        return ErrorDto(
            False,
            f"Could not generate the Excel file: {error}",
            HttpStatusCode.UNPROCESSABLE_ENTITY,
        )

    return SuccessDto(True, "Excel file(s) generated.", HttpStatusCode.OK)
