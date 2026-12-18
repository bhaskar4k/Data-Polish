"""Converts any supported data file to Parquet.

Parquet is the canonical on-disk format for downstream analytics in this project: columnar,
typed, compressed, and read-cheaply by polars. The RAW folder keeps the original upload (CSV,
XLSX, parquet) exactly as the user sent it; INGEST stores a parquet mirror the rest of the
pipeline consumes.
"""

import os
import shutil

from .DataReader import (
    GetExtension,
    IsSupported,
    ReadFileAsPolarsLazyFrame,
    SupportedExtensions,
)
from ..dto import BaseDto, ErrorDto, SuccessDto
from ..enums import HttpStatusCode
from ..registry import expose


def SaveLazyFrameAsParquet(Lazy, TargetPath: str) -> None:
    """Streams a polars LazyFrame to TargetPath as parquet, creating the parent directory.

    Centralized so every parquet write in the pipeline (initial conversion, column removal,
    future transforms) uses the same options and never materializes the frame in memory.
    """
    os.makedirs(os.path.dirname(TargetPath) or ".", exist_ok=True)
    Lazy.sink_parquet(TargetPath)


def SaveLazyFrameAsCsv(Lazy, TargetPath: str) -> None:
    """Streams a polars LazyFrame to TargetPath as CSV, creating the parent directory.

    sink_csv writes one batch at a time, so memory stays flat for very large datasets.
    """
    os.makedirs(os.path.dirname(TargetPath) or ".", exist_ok=True)
    Lazy.sink_csv(TargetPath)


def ResetFolder(DestinationFolderpath: str) -> None:
    """Empties DestinationFolderpath (creating it if missing) so old files cannot leak into new output."""
    if os.path.isdir(DestinationFolderpath):
        # shutil.rmtree removes the folder itself; recreate it immediately so later writes
        # do not need to care whether this helper reset or created it.
        shutil.rmtree(DestinationFolderpath)

    os.makedirs(DestinationFolderpath, exist_ok=True)


@expose
def ConvertToParquet(SourcePath: str, TargetPath: str) -> BaseDto:
    """
    Reads SourcePath (CSV, Parquet, XLSX, XLS) and writes it to TargetPath as Parquet.
    Creates the target directory if it does not exist. The source file is left untouched.
    """
    if not os.path.isfile(SourcePath):
        return ErrorDto(False, "Source file not found.", HttpStatusCode.NOT_FOUND)

    if not IsSupported(SourcePath):
        return ErrorDto(
            False,
            f"Unsupported source file type '{GetExtension(SourcePath)}'. Supported: {', '.join(SupportedExtensions)}",
            HttpStatusCode.BAD_REQUEST,
        )

    if GetExtension(TargetPath) != ".parquet":
        return ErrorDto(False, "Target file must end with '.parquet'.", HttpStatusCode.BAD_REQUEST)

    try:
        SaveLazyFrameAsParquet(ReadFileAsPolarsLazyFrame(SourcePath), TargetPath)
    except Exception as error:
        return ErrorDto(False, f"Could not convert the file: {error}", HttpStatusCode.UNPROCESSABLE_ENTITY)

    return SuccessDto(True, "File converted to Parquet.", HttpStatusCode.OK)


@expose
def DeleteColumnFromParquet(FilePath: str, ColumnName: str, SaveFilePath: str) -> BaseDto:
    """Drops ColumnName from the parquet at FilePath and saves the result to SaveFilePath.

    FilePath is left untouched. Writes to a sibling .tmp file first and then atomically moves
    it to SaveFilePath with os.replace, so a crash mid-write cannot leave a half-written file.
    The temp file is cleaned up on any failure path.
    """
    if not os.path.isfile(FilePath):
        return ErrorDto(False, "File not found.", HttpStatusCode.NOT_FOUND)

    if GetExtension(FilePath) != ".parquet":
        return ErrorDto(False, "Only .parquet files are supported for column removal.", HttpStatusCode.BAD_REQUEST)

    if not SaveFilePath or GetExtension(SaveFilePath) != ".parquet":
        return ErrorDto(False, "Save file must end with '.parquet'.", HttpStatusCode.BAD_REQUEST)

    if not ColumnName or not ColumnName.strip():
        return ErrorDto(False, "Column name is required.", HttpStatusCode.BAD_REQUEST)

    TempPath = SaveFilePath + ".tmp"

    try:
        Lazy = ReadFileAsPolarsLazyFrame(FilePath)
        Schema = Lazy.collect_schema()
        ColumnNames = Schema.names()

        if ColumnName not in ColumnNames:
            return ErrorDto(
                False,
                f"Column '{ColumnName}' not found in file.",
                HttpStatusCode.NOT_FOUND,
            )

        if len(ColumnNames) <= 1:
            return ErrorDto(
                False,
                "Cannot delete the last remaining column.",
                HttpStatusCode.BAD_REQUEST,
            )

        SaveLazyFrameAsParquet(Lazy.drop(ColumnName), TempPath)
        os.replace(TempPath, SaveFilePath)
        
    except Exception as error:
        if os.path.exists(TempPath):
            try:
                os.remove(TempPath)
            except OSError:
                pass

        return ErrorDto(
            False,
            f"Could not drop the column: {error}",
            HttpStatusCode.UNPROCESSABLE_ENTITY,
        )

    return SuccessDto(
        True,
        "Column removed from file.",
        HttpStatusCode.OK,
    )


@expose
def RenameColumnInParquet(FilePath: str, OldName: str, NewName: str, SaveFilePath: str) -> BaseDto:
    """Renames a column in the parquet at FilePath and saves the result to SaveFilePath.

    FilePath is left untouched. Writes to a sibling .tmp file first and then atomically moves
    it to SaveFilePath with os.replace, so a crash mid-write cannot leave a half-written file.
    The temp file is cleaned up on any failure path.
    """
    if not os.path.isfile(FilePath):
        return ErrorDto(False, "File not found.", HttpStatusCode.NOT_FOUND)

    if GetExtension(FilePath) != ".parquet":
        return ErrorDto(False, "Only .parquet files are supported for column rename.", HttpStatusCode.BAD_REQUEST)

    if not SaveFilePath or GetExtension(SaveFilePath) != ".parquet":
        return ErrorDto(False, "Save file must end with '.parquet'.", HttpStatusCode.BAD_REQUEST)

    if not OldName or not OldName.strip():
        return ErrorDto(False, "Current column name is required.", HttpStatusCode.BAD_REQUEST)

    if not NewName or not NewName.strip():
        return ErrorDto(False, "New column name is required.", HttpStatusCode.BAD_REQUEST)

    if OldName == NewName:
        return ErrorDto(False, "The new name matches the current name.", HttpStatusCode.BAD_REQUEST)

    TempPath = SaveFilePath + ".tmp"

    try:
        Lazy = ReadFileAsPolarsLazyFrame(FilePath)
        ColumnNames = Lazy.collect_schema().names()

        if OldName not in ColumnNames:
            return ErrorDto(
                False,
                f"Column '{OldName}' not found in file.",
                HttpStatusCode.NOT_FOUND,
            )

        if NewName in ColumnNames:
            return ErrorDto(
                False,
                f"Column '{NewName}' already exists in file.",
                HttpStatusCode.BAD_REQUEST,
            )

        SaveLazyFrameAsParquet(Lazy.rename({OldName: NewName}), TempPath)
        os.replace(TempPath, SaveFilePath)

    except Exception as error:
        if os.path.exists(TempPath):
            try:
                os.remove(TempPath)
            except OSError:
                pass

        return ErrorDto(
            False,
            f"Could not rename the column: {error}",
            HttpStatusCode.UNPROCESSABLE_ENTITY,
        )

    return SuccessDto(
        True,
        "Column renamed in file.",
        HttpStatusCode.OK,
    )
