from enum import Enum


class DuplicateKeepOrder(str, Enum):
    """Which row of each duplicate group the KEEP_BY_COLUMN strategy keeps.

    The string values are part of the contract with the Node API (DuplicateKeepOrder in
    api/src/enum/DropdownEnum.ts) and the seeded T_DROPDOWN.dropdown_enum, so never rename them; only add new ones.
    """

    Highest = "KEEP_HIGHEST"
    Lowest = "KEEP_LOWEST"
