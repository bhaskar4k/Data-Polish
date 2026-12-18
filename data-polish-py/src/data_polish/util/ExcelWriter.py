"""Writes data to Excel workbooks.

Excel caps a sheet at 1,048,576 rows, so large frames are written as several workbooks
(chunks) of at most 1,000,000 rows each.
"""

import os

import polars as pl


# Excel's hard limit is 1,048,576; we pick a round 1,000,000 so a count/limit mismatch cannot
# push the final chunk past the cap, and so the file naming matches the "1 million per file"
# contract the caller advertises.
ExcelChunkRowCount = 1_000_000


def WriteExcelChunks(Lazy: pl.LazyFrame, DestinationFolderpath: str, GeneratedFileName: str) -> list[str]:
    """Writes the LazyFrame into one-million-row .xlsx chunks and returns the file names.

    Row count is computed once up front so we know how many chunks to produce without
    materializing the frame. Each chunk slice is collected on its own so only one chunk
    is in memory at a time; this is important for datasets with tens of millions of rows.
    """
    Total = Lazy.select(pl.len()).collect().item()

    # An empty dataset still gets one (empty) chunk so the caller always has a file to serve.
    ChunkCount = max(1, (Total + ExcelChunkRowCount - 1) // ExcelChunkRowCount)
    FileNames: list[str] = []

    for Index in range(ChunkCount):
        Offset = Index * ExcelChunkRowCount
        FileName = f"{GeneratedFileName} - Chunk {Index + 1}.xlsx"
        FilePath = os.path.join(DestinationFolderpath, FileName)

        Chunk = Lazy.slice(Offset, ExcelChunkRowCount).collect()
        Chunk.write_excel(FilePath)
        FileNames.append(FileName)

    return FileNames
