import { ConnectionPool } from "../../data-access-layer/database";
import { DropdownTypeMaster, DuplicateHandlingStrategy, DuplicateKeepOrder, MissingValueReplacementStrategy } from "../../enum/DropdownEnum";

// One T_DROPDOWN row; dropdown_enum must be unique across every dropdown type
interface DropdownSeed {
    dropdown_type: DropdownTypeMaster;
    dropdown_enum: string;
    dropdown_name: string;
    dropdown_description: string;
    is_active: number;
}

const dropdowns: DropdownSeed[] = [
    {
        dropdown_type: DropdownTypeMaster.MissingValueReplacement,
        dropdown_enum: MissingValueReplacementStrategy.Mean,
        dropdown_name: "Mean imputation",
        dropdown_description:
            "Replaces every null in the column with the arithmetic mean of its non-null values. Works on numeric columns only.",
        is_active: 1
    },
    {
        dropdown_type: DropdownTypeMaster.MissingValueReplacement,
        dropdown_enum: MissingValueReplacementStrategy.Median,
        dropdown_name: "Median imputation",
        dropdown_description:
            "Replaces every null in the column with the median of its non-null values. Robust to outliers; numeric columns only.",
        is_active: 1
    },
    {
        dropdown_type: DropdownTypeMaster.MissingValueReplacement,
        dropdown_enum: MissingValueReplacementStrategy.Mode,
        dropdown_name: "Mode imputation",
        dropdown_description:
            "Replaces every null in the column with the most frequent non-null value. Suitable for categorical and numeric columns.",
        is_active: 1
    },
    {
        dropdown_type: DropdownTypeMaster.MissingValueReplacement,
        dropdown_enum: MissingValueReplacementStrategy.Min,
        dropdown_name: "Minimum-value imputation",
        dropdown_description:
            "Replaces every null in the column with its smallest non-null value. Numeric or date-like columns only.",
        is_active: 1
    },
    {
        dropdown_type: DropdownTypeMaster.MissingValueReplacement,
        dropdown_enum: MissingValueReplacementStrategy.Max,
        dropdown_name: "Maximum-value imputation",
        dropdown_description:
            "Replaces every null in the column with its largest non-null value. Numeric or date-like columns only.",
        is_active: 1
    },
    {
        dropdown_type: DropdownTypeMaster.MissingValueReplacement,
        dropdown_enum: MissingValueReplacementStrategy.Constant,
        dropdown_name: "Constant-value imputation",
        dropdown_description:
            "Replaces every null in the column with a fixed value you provide. The value must match the column's data type.",
        is_active: 1
    },
    {
        dropdown_type: DropdownTypeMaster.MissingValueReplacement,
        dropdown_enum: MissingValueReplacementStrategy.ForwardFill,
        dropdown_name: "Forward fill",
        dropdown_description:
            "Propagates the previous non-null value forward over nulls. Row order matters; leading nulls are left unchanged.",
        is_active: 1
    },
    {
        dropdown_type: DropdownTypeMaster.MissingValueReplacement,
        dropdown_enum: MissingValueReplacementStrategy.BackwardFill,
        dropdown_name: "Backward fill",
        dropdown_description:
            "Propagates the next non-null value backward over nulls. Row order matters; trailing nulls are left unchanged.",
        is_active: 1
    },
    {
        dropdown_type: DropdownTypeMaster.DuplicateHandling,
        dropdown_enum: DuplicateHandlingStrategy.KeepFirst,
        dropdown_name: "Keep first",
        dropdown_description:
            "Keeps the first row of each group of duplicates and removes the rest. Row order decides which one stays.",
        is_active: 1
    },
    {
        dropdown_type: DropdownTypeMaster.DuplicateHandling,
        dropdown_enum: DuplicateHandlingStrategy.KeepLast,
        dropdown_name: "Keep last",
        dropdown_description:
            "Keeps the last row of each group of duplicates and removes the rest. Row order decides which one stays.",
        is_active: 1
    },
    {
        dropdown_type: DropdownTypeMaster.DuplicateHandling,
        dropdown_enum: DuplicateHandlingStrategy.RemoveAll,
        dropdown_name: "Remove all duplicates",
        dropdown_description:
            "Removes every row that has a duplicate, including the first one, so only rows that were already unique stay.",
        is_active: 1
    },
    {
        dropdown_type: DropdownTypeMaster.DuplicateHandling,
        dropdown_enum: DuplicateHandlingStrategy.KeepByColumn,
        dropdown_name: "Keep by column",
        dropdown_description:
            "Keeps one row of each group chosen by another column, e.g. the newest date or the highest value, and removes the rest.",
        is_active: 1
    },
    {
        dropdown_type: DropdownTypeMaster.DuplicateHandling,
        dropdown_enum: DuplicateHandlingStrategy.FlagOnly,
        dropdown_name: "Flag only",
        dropdown_description:
            "Removes nothing. Adds an is_duplicate column marking every row that has a duplicate, so you can review them first.",
        is_active: 1
    },
    {
        dropdown_type: DropdownTypeMaster.DuplicateKeepOrder,
        dropdown_enum: DuplicateKeepOrder.Highest,
        dropdown_name: "Highest value",
        dropdown_description: "Keeps the row with the largest value, e.g. the latest date.",
        is_active: 1
    },
    {
        dropdown_type: DropdownTypeMaster.DuplicateKeepOrder,
        dropdown_enum: DuplicateKeepOrder.Lowest,
        dropdown_name: "Lowest value",
        dropdown_description: "Keeps the row with the smallest value, e.g. the earliest date.",
        is_active: 1
    }
];

/* Inserts each dropdown value, or updates it if its dropdown_enum already exists. */
export async function SeedTDropdown(): Promise<void> {
    const pool = await ConnectionPool;
    const connection = await pool.getConnection();

    try {
        await connection.beginTransaction();

        for (const item of dropdowns) {
            // Checks whether this dropdown value is already seeded
            const [existing] = await connection.execute<any[]>(
                `SELECT id
                 FROM T_DROPDOWN
                 WHERE dropdown_enum = ?
                 LIMIT 1`,
                [item.dropdown_enum]
            );

            if (existing.length > 0) {
                await connection.execute(
                    `UPDATE T_DROPDOWN
                     SET dropdown_type = ?,
                         dropdown_name = ?,
                         dropdown_description = ?,
                         is_active = ?
                     WHERE id = ?`,
                    [
                        item.dropdown_type,
                        item.dropdown_name,
                        item.dropdown_description,
                        item.is_active,
                        existing[0].id
                    ]
                );
            } else {
                await connection.execute(
                    `INSERT INTO T_DROPDOWN
                        (dropdown_type, dropdown_enum, dropdown_name, dropdown_description, is_active)
                     VALUES (?, ?, ?, ?, ?)`,
                    [
                        item.dropdown_type,
                        item.dropdown_enum,
                        item.dropdown_name,
                        item.dropdown_description,
                        item.is_active
                    ]
                );
            }
        }

        await connection.commit();

        console.log("✅ T_DROPDOWN Seeded Successfully.");
    } catch (error) {
        await connection.rollback();
        throw error;
    } finally {
        connection.release();
    }
}
