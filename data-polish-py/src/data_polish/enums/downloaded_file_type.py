from enum import IntEnum


class DownloadedFileType(IntEnum):
    """File types a processed dataset can be downloaded as.

    The numeric values are part of the contract with the Node API (api/src/enum/DownloadedFileType.ts)
    and the Angular app (app/src/app/enums/downloaded-file-type.enum.ts), so never renumber them; only add new ones.
    """

    Excel = 1
    CSV = 2
    Parquet = 3
