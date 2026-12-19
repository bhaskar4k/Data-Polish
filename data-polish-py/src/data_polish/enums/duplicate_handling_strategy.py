from enum import Enum


class DuplicateHandlingStrategy(str, Enum):
    """Ways to handle a dataset's duplicate rows.

    The string values are part of the contract with the Node API (DuplicateHandlingStrategy in
    api/src/enum/DropdownEnum.ts) and the seeded T_DROPDOWN.dropdown_enum, so never rename them; only add new ones.
    """

    KeepFirst = "KEEP_FIRST"
    KeepLast = "KEEP_LAST"
    RemoveAll = "REMOVE_ALL"
    KeepByColumn = "KEEP_BY_COLUMN"
    FlagOnly = "FLAG_ONLY"
