"""Duplicate-row handling.

GetDuplicateSummary only reads: it counts how many rows of a dataset are duplicates, either of
the whole row or of a chosen set of key columns, without changing the file.

HandleDuplicates applies a DuplicateHandlingStrategy and saves the result to a new file
(SaveFilePath), leaving the source file untouched, the same way column rename and delete work.

Everything runs on a polars LazyFrame; the summary only materializes the grouped key columns.
"""

import os
from typing import Any

import polars as pl

from ..dto import BaseDto, ErrorDto, SuccessDto
from ..enums import DuplicateHandlingStrategy, DuplicateKeepOrder, HttpStatusCode
from ..ingestion.DataReader import GetExtension, IsSupported, ReadFileAsPolarsLazyFrame, SupportedExtensions
from ..ingestion.FileWriter import SaveLazyFrameAsParquet
from ..registry import expose


# How many of the largest duplicate groups are returned as samples, and the most a caller may ask for
DefaultSampleGroupCount = 5
MaxSampleGroupCount = 50

# Name of the per-group row count; picked so it can't clash with a real column name
CountColumn = "__duplicate_count__"

# Helper columns HandleDuplicates adds while it works and drops before saving
RowIndexColumn = "__duplicate_row_index__"
MatchColumnPrefix = "__duplicate_match_"

# Column FLAG_ONLY adds to mark every row that has a duplicate
FlagColumn = "is_duplicate"


def BuildMatchColumns(
    Lazy: pl.LazyFrame,
    KeyColumns: list[str],
    IgnoreCase: bool,
    TrimSpaces: bool,
    Aliases: list[str] | None = None,
) -> list[pl.Expr]:
    """Returns one expression per key column holding the value duplicates are matched on.

    Text columns are trimmed and/or lower-cased when asked, so " John@Mail.com" and "john@mail.com"
    match; other types are compared as they are. Each expression keeps its column's name, or takes
    the matching name from Aliases so the original column can stay unchanged beside it.
    """
    Schema = Lazy.collect_schema()
    Expressions: list[pl.Expr] = []

    for Index, Name in enumerate(KeyColumns):
        Expression = pl.col(Name)

        if Schema[Name] == pl.String:
            if TrimSpaces:
                Expression = Expression.str.strip_chars()
            if IgnoreCase:
                Expression = Expression.str.to_lowercase()

        Expressions.append(Expression.alias(Aliases[Index] if Aliases else Name))

    return Expressions


@expose
def GetDuplicateSummary(
    FilePath: str,
    KeyColumns: list[str] | None = None,
    IgnoreCase: bool = False,
    TrimSpaces: bool = False,
    SampleGroupCount: int = DefaultSampleGroupCount,
) -> BaseDto:
    """Counts the duplicate rows of the file at FilePath without changing it.

    Rows are duplicates when they match on every column in KeyColumns, or on all columns when
    KeyColumns is empty. IgnoreCase and TrimSpaces apply to text columns. Nulls match nulls.

    Returns a SuccessDto whose data is:
        {
            totalRows, duplicateRows (every row that has a duplicate), removableRows (rows that
            "keep first" would remove), duplicateGroups, duplicatePercentage (duplicateRows / totalRows),
            keyColumns, sampleGroups: [ { values: { column: value }, count } ] (largest groups first)
        }
    """
    if not os.path.isfile(FilePath):
        return ErrorDto(None, "File not found.", HttpStatusCode.NOT_FOUND)

    if not IsSupported(FilePath):
        return ErrorDto(
            None,
            f"Unsupported file type '{GetExtension(FilePath)}'. Supported: {', '.join(SupportedExtensions)}",
            HttpStatusCode.BAD_REQUEST,
        )

    if not isinstance(SampleGroupCount, int) or SampleGroupCount < 0:
        return ErrorDto(None, "SampleGroupCount must be zero or a positive integer.", HttpStatusCode.BAD_REQUEST)

    SampleLimit = min(SampleGroupCount, MaxSampleGroupCount)

    try:
        Lazy = ReadFileAsPolarsLazyFrame(FilePath)
        ColumnNames = Lazy.collect_schema().names()

        # Matches on all columns when no key columns are given
        Keys = list(dict.fromkeys(KeyColumns)) if KeyColumns else list(ColumnNames)

        Missing = [Name for Name in Keys if Name not in ColumnNames]
        if Missing:
            return ErrorDto(None, f"Column(s) not found in file: {', '.join(Missing)}.", HttpStatusCode.BAD_REQUEST)

        if not Keys:
            return ErrorDto(None, "The file has no columns.", HttpStatusCode.BAD_REQUEST)

        # Groups rows by their (normalized) key values and keeps only groups with more than one row
        Groups = (
            Lazy.select(BuildMatchColumns(Lazy, Keys, IgnoreCase, TrimSpaces))
            .group_by(Keys)
            .agg(pl.len().alias(CountColumn))
            .filter(pl.col(CountColumn) > 1)
            .collect()
        )

        TotalRows = Lazy.select(pl.len()).collect().item()
        DuplicateGroups = Groups.height
        DuplicateRows = int(Groups[CountColumn].sum()) if DuplicateGroups > 0 else 0

        # The largest groups first, as samples the user can recognize
        SampleGroups: list[dict[str, Any]] = [
            {"values": {Name: Row[Name] for Name in Keys}, "count": int(Row[CountColumn])}
            for Row in Groups.sort(CountColumn, descending=True).head(SampleLimit).to_dicts()
        ]

    except Exception as error:  # noqa: BLE001 - unreadable files are a client problem, not a crash
        return ErrorDto(
            None,
            f"Could not count the duplicates: {error}",
            HttpStatusCode.UNPROCESSABLE_ENTITY,
        )

    return SuccessDto(
        {
            "totalRows": TotalRows,
            "duplicateRows": DuplicateRows,
            "removableRows": DuplicateRows - DuplicateGroups,
            "duplicateGroups": DuplicateGroups,
            "duplicatePercentage": round(DuplicateRows / TotalRows * 100, 2) if TotalRows > 0 else 0.0,
            "keyColumns": Keys,
            "sampleGroups": SampleGroups,
        },
        "Duplicate summary retrieved.",
        HttpStatusCode.OK,
    )


@expose
def HandleDuplicates(
    FilePath: str,
    SaveFilePath: str,
    Strategy: str,
    KeyColumns: list[str] | None = None,
    OrderByColumn: str | None = None,
    OrderDirection: str | None = None,
    IgnoreCase: bool = False,
    TrimSpaces: bool = False,
) -> BaseDto:
    """Applies a duplicate-handling Strategy to the parquet at FilePath and saves the result to SaveFilePath.

    Rows are duplicates when they match on every column in KeyColumns, or on all columns when
    KeyColumns is empty; IgnoreCase and TrimSpaces apply to text columns and only affect matching,
    never the saved values. Nulls match nulls. Kept rows stay in their original order.

    Strategy is a DuplicateHandlingStrategy value:
        KEEP_FIRST      keeps the first row of each group
        KEEP_LAST       keeps the last row of each group
        REMOVE_ALL      removes every row that has a duplicate
        KEEP_BY_COLUMN  keeps the row with the highest or lowest OrderByColumn value
                        (OrderDirection is a DuplicateKeepOrder value; ties keep the first row)
        FLAG_ONLY       removes nothing and adds an is_duplicate column

    FilePath is left untouched. Writes to a sibling .tmp file first and then atomically moves it to
    SaveFilePath with os.replace, so a crash mid-write cannot leave a half-written file.
    Returns True as data once the file is written.
    """
    if not os.path.isfile(FilePath):
        return ErrorDto(False, "File not found.", HttpStatusCode.NOT_FOUND)

    if GetExtension(FilePath) != ".parquet":
        return ErrorDto(False, "Only .parquet files are supported for duplicate handling.", HttpStatusCode.BAD_REQUEST)

    if not SaveFilePath or GetExtension(SaveFilePath) != ".parquet":
        return ErrorDto(False, "Save file must end with '.parquet'.", HttpStatusCode.BAD_REQUEST)

    try:
        StrategyValue = DuplicateHandlingStrategy(Strategy)
    except ValueError:
        return ErrorDto(False, f"Unknown duplicate handling strategy '{Strategy}'.", HttpStatusCode.BAD_REQUEST)

    TempPath = SaveFilePath + ".tmp"

    try:
        Lazy = ReadFileAsPolarsLazyFrame(FilePath)
        ColumnNames = Lazy.collect_schema().names()

        # Matches on all columns when no key columns are given
        Keys = list(dict.fromkeys(KeyColumns)) if KeyColumns else list(ColumnNames)

        Missing = [Name for Name in Keys if Name not in ColumnNames]
        if Missing:
            return ErrorDto(False, f"Column(s) not found in file: {', '.join(Missing)}.", HttpStatusCode.BAD_REQUEST)

        if not Keys:
            return ErrorDto(False, "The file has no columns.", HttpStatusCode.BAD_REQUEST)

        # Checks what KEEP_BY_COLUMN and FLAG_ONLY need
        Descending = False

        if StrategyValue == DuplicateHandlingStrategy.KeepByColumn:
            if not OrderByColumn or OrderByColumn not in ColumnNames:
                return ErrorDto(False, "Keep by column needs a column of the file to decide by.", HttpStatusCode.BAD_REQUEST)

            try:
                Descending = DuplicateKeepOrder(OrderDirection) == DuplicateKeepOrder.Highest
            except ValueError:
                return ErrorDto(False, f"Unknown keep order '{OrderDirection}'.", HttpStatusCode.BAD_REQUEST)

        if StrategyValue == DuplicateHandlingStrategy.FlagOnly and FlagColumn in ColumnNames:
            return ErrorDto(False, f"The file already has a column named '{FlagColumn}'.", HttpStatusCode.BAD_REQUEST)

        # Adds the original row number and the (normalized) key values as helper columns
        MatchColumns = [f"{MatchColumnPrefix}{Index}__" for Index in range(len(Keys))]
        Working = Lazy.with_row_index(RowIndexColumn).with_columns(
            BuildMatchColumns(Lazy, Keys, IgnoreCase, TrimSpaces, MatchColumns)
        )

        # Applies the strategy; every branch keeps the original row order
        if StrategyValue == DuplicateHandlingStrategy.KeepFirst:
            Result = Working.unique(subset=MatchColumns, keep="first", maintain_order=True)

        elif StrategyValue == DuplicateHandlingStrategy.KeepLast:
            Result = Working.unique(subset=MatchColumns, keep="last", maintain_order=True)

        elif StrategyValue == DuplicateHandlingStrategy.RemoveAll:
            Result = Working.unique(subset=MatchColumns, keep="none", maintain_order=True)

        elif StrategyValue == DuplicateHandlingStrategy.KeepByColumn:
            # Puts each group's wanted row first (nulls last, ties by original order), keeps it,
            # then puts the kept rows back in their original order
            Result = (
                Working.sort(
                    [OrderByColumn, RowIndexColumn],
                    descending=[Descending, False],
                    nulls_last=True,
                )
                .unique(subset=MatchColumns, keep="first", maintain_order=True)
                .sort(RowIndexColumn)
            )

        else:  # FLAG_ONLY
            Result = Working.with_columns(
                (pl.len().over(MatchColumns) > 1).alias(FlagColumn)
            )

        # Drops the helper columns and saves the result as the new file
        Result = Result.drop([RowIndexColumn, *MatchColumns])

        SaveLazyFrameAsParquet(Result, TempPath)
        os.replace(TempPath, SaveFilePath)

    except Exception as error:  # noqa: BLE001 - propagate as a response, never as a crash
        if os.path.exists(TempPath):
            try:
                os.remove(TempPath)
            except OSError:
                pass

        return ErrorDto(
            False,
            f"Could not handle the duplicates: {error}",
            HttpStatusCode.UNPROCESSABLE_ENTITY,
        )

    return SuccessDto(True, "Duplicates handled.", HttpStatusCode.OK)
