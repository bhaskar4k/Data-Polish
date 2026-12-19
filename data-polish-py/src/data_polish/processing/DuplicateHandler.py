"""Duplicate-row handling.

GetDuplicateSummary only reads: it counts how many rows of a dataset are duplicates, either of
the whole row or of a chosen set of key columns, without changing the file. Everything runs on a
polars LazyFrame, so only the grouped key columns are materialized, never the whole dataset.
"""

import os
from typing import Any

import polars as pl

from ..dto import BaseDto, ErrorDto, SuccessDto
from ..enums import HttpStatusCode
from ..ingestion.DataReader import GetExtension, IsSupported, ReadFileAsPolarsLazyFrame, SupportedExtensions
from ..registry import expose


# How many of the largest duplicate groups are returned as samples, and the most a caller may ask for
DefaultSampleGroupCount = 5
MaxSampleGroupCount = 50

# Name of the per-group row count; picked so it can't clash with a real column name
CountColumn = "__duplicate_count__"


def BuildMatchColumns(Lazy: pl.LazyFrame, KeyColumns: list[str], IgnoreCase: bool, TrimSpaces: bool) -> list[pl.Expr]:
    """Returns one expression per key column holding the value duplicates are matched on.

    Text columns are trimmed and/or lower-cased when asked, so " John@Mail.com" and "john@mail.com"
    match; other types are compared as they are. Each expression keeps its column's name.
    """
    Schema = Lazy.collect_schema()
    Expressions: list[pl.Expr] = []

    for Name in KeyColumns:
        Expression = pl.col(Name)

        if Schema[Name] == pl.String:
            if TrimSpaces:
                Expression = Expression.str.strip_chars()
            if IgnoreCase:
                Expression = Expression.str.to_lowercase()

        Expressions.append(Expression.alias(Name))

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
