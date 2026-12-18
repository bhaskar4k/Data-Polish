from enum import Enum


class MissingValueReplacementStrategy(str, Enum):
    """Strategies for filling a column's missing values.

    The string values are part of the contract with the Node API (MissingValueReplacementStrategy in
    api/src/enum/DropdownEnum.ts) and the seeded T_DROPDOWN.dropdown_enum, so never rename them; only add new ones.
    """

    Mean = "MEAN"
    Median = "MEDIAN"
    Mode = "MODE"
    Min = "MIN"
    Max = "MAX"
    Constant = "CONSTANT"
    ForwardFill = "FORWARD_FILL"
    BackwardFill = "BACKWARD_FILL"
