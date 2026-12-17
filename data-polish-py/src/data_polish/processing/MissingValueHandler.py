"""Missing-value handling.

Dispatches on `ReplacementStrategy` (string enum matching `MissingValueReplacementStrategy`
in `api/src/enum/DropdownEnum.ts`) and saves the parquet with the chosen column cleaned to a
new file, leaving the source file untouched. Everything runs on a polars LazyFrame so a huge
dataset streams end to end: the aggregate used by the strategy (mean/median/mode/min/max) is
expressed inside `fill_null`, so polars plans a single scan and `sink_parquet` writes without
materializing the frame in memory.
"""

import os
from typing import Any, Callable

import polars as pl

from ..dto import BaseDto, ErrorDto, SuccessDto
from ..enums import HttpStatusCode
from ..ingestion.DataReader import GetExtension, ReadFileAsPolarsLazyFrame
from ..ingestion.FileWriter import SaveLazyFrameAsParquet
from ..registry import expose


# Mirrors MissingValueReplacementStrategy in api/src/enum/DropdownEnum.ts. Values are the contract
# across Node, Python and the DB-seeded T_DROPDOWN.dropdown_enum; never rename, only add.
MEAN = "MEAN"
MEDIAN = "MEDIAN"
MODE = "MODE"
MIN = "MIN"
MAX = "MAX"
CONSTANT = "CONSTANT"
FORWARD_FILL = "FORWARD_FILL"
BACKWARD_FILL = "BACKWARD_FILL"


def _apply_mean(lf: pl.LazyFrame, column: str, _constant: str | None) -> pl.LazyFrame:
    return lf.with_columns(pl.col(column).fill_null(pl.col(column).mean()))


def _apply_median(lf: pl.LazyFrame, column: str, _constant: str | None) -> pl.LazyFrame:
    return lf.with_columns(pl.col(column).fill_null(pl.col(column).median()))


def _apply_mode(lf: pl.LazyFrame, column: str, _constant: str | None) -> pl.LazyFrame:
    # Expr.mode returns every tied value; .first() picks a deterministic one, matching what
    # sklearn's SimpleImputer does for ties. drop_nulls keeps the mode well-defined when nulls
    # outnumber everything else.
    return lf.with_columns(
        pl.col(column).fill_null(pl.col(column).drop_nulls().mode().first())
    )


def _apply_min(lf: pl.LazyFrame, column: str, _constant: str | None) -> pl.LazyFrame:
    return lf.with_columns(pl.col(column).fill_null(pl.col(column).min()))


def _apply_max(lf: pl.LazyFrame, column: str, _constant: str | None) -> pl.LazyFrame:
    return lf.with_columns(pl.col(column).fill_null(pl.col(column).max()))


def _apply_constant(lf: pl.LazyFrame, column: str, constant: str | None) -> pl.LazyFrame:
    if constant is None:
        raise ValueError("Constant strategy requires a value.")

    # The incoming constant is always a string (the UI's text input). Cast it to the column's
    # dtype so the fill matches the column's native type instead of becoming String across the
    # column. collect_schema reads only the lazy plan's schema, no data is scanned.
    dtype = lf.collect_schema()[column]
    literal = pl.lit(constant).cast(dtype, strict=True)

    return lf.with_columns(pl.col(column).fill_null(literal))


def _apply_forward_fill(lf: pl.LazyFrame, column: str, _constant: str | None) -> pl.LazyFrame:
    return lf.with_columns(pl.col(column).forward_fill())


def _apply_backward_fill(lf: pl.LazyFrame, column: str, _constant: str | None) -> pl.LazyFrame:
    return lf.with_columns(pl.col(column).backward_fill())


# Switch over strategy. Keeping this as a map (rather than if/elif) keeps the dispatch in one
# place and makes it easy to add a strategy later: define `_apply_x`, register it here, and the
# enum constant above.
_STRATEGY_HANDLERS: dict[str, Callable[[pl.LazyFrame, str, str | None], pl.LazyFrame]] = {
    MEAN: _apply_mean,
    MEDIAN: _apply_median,
    MODE: _apply_mode,
    MIN: _apply_min,
    MAX: _apply_max,
    CONSTANT: _apply_constant,
    FORWARD_FILL: _apply_forward_fill,
    BACKWARD_FILL: _apply_backward_fill,
}


@expose
def HandleMissingValue(
    FilePath: str,
    ColumnName: str,
    ReplacementStrategy: str,
    SaveFilePath: str,
    ConstantValue: Any = None,
) -> BaseDto:
    """Fills nulls in ColumnName of the parquet at FilePath using ReplacementStrategy
    and saves the result to SaveFilePath.

    FilePath is left untouched. Writes to a sibling .tmp file first and then atomically moves
    it to SaveFilePath with os.replace, so a crash mid-write cannot leave a half-written file.
    The temp file is cleaned up on any failure path.

    ReplacementStrategy is one of MEAN / MEDIAN / MODE / MIN / MAX / CONSTANT / FORWARD_FILL /
    BACKWARD_FILL. ConstantValue is required (and only used) when it is CONSTANT.
    """
    if not os.path.isfile(FilePath):
        return ErrorDto(False, "File not found.", HttpStatusCode.NOT_FOUND)

    if GetExtension(FilePath) != ".parquet":
        return ErrorDto(False, "Only .parquet files are supported for missing-value handling.", HttpStatusCode.BAD_REQUEST)

    if not SaveFilePath or GetExtension(SaveFilePath) != ".parquet":
        return ErrorDto(False, "Save file must end with '.parquet'.", HttpStatusCode.BAD_REQUEST)

    if not ColumnName or not ColumnName.strip():
        return ErrorDto(False, "Column name is required.", HttpStatusCode.BAD_REQUEST)

    handler = _STRATEGY_HANDLERS.get(ReplacementStrategy)
    if handler is None:
        return ErrorDto(
            False,
            f"Unknown replacement strategy '{ReplacementStrategy}'.",
            HttpStatusCode.BAD_REQUEST,
        )

    TempPath = SaveFilePath + ".tmp"
    constant = str(ConstantValue) if ConstantValue is not None else None

    try:
        lf = ReadFileAsPolarsLazyFrame(FilePath)

        # collect_schema reads only the lazy plan's schema (parquet footer), nothing is
        # materialized.
        column_names = lf.collect_schema().names()

        if ColumnName not in column_names:
            return ErrorDto(
                False,
                f"Column '{ColumnName}' not found in file.",
                HttpStatusCode.NOT_FOUND,
            )

        cleaned = handler(lf, ColumnName, constant)

        # Streams the lazy plan to disk; the frame is never materialized in memory.
        SaveLazyFrameAsParquet(cleaned, TempPath)
        os.replace(TempPath, SaveFilePath)

    except Exception as error:
        if os.path.exists(TempPath):
            try:
                os.remove(TempPath)
            except OSError:
                pass

        return ErrorDto(
            False,
            f"Could not apply the replacement strategy: {error}",
            HttpStatusCode.UNPROCESSABLE_ENTITY,
        )

    return SuccessDto(
        {
            "filePath": SaveFilePath,
            "columnName": ColumnName,
            "strategy": ReplacementStrategy,
        },
        "Missing values handled.",
        HttpStatusCode.OK,
    )
