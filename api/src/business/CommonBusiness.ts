import { validate as IsValidUuid } from "uuid";
import { ConnectionPool } from "../data-access-layer/database";
import { RedisCaching } from "../caching/RedisCaching";
import { UserData } from "../entity/AuthenticationEntity";
import { Dropdown, DropdownRow, MenuItem, MenuRow } from "../entity/CommonEntity";
import { DropdownTypeMaster } from "../enum/DropdownEnum";
import { DatasetOwnerIdRow, DatasetVersionRow } from "../entity/DatasetEntity";
import { MenuAccessType, Status } from "../enum/CommonEnum";
import { Logger } from "../log/Logger";
import { GetMenuCacheKey } from "../util/CacheKeyUtil";


export class CommonBusiness {
    /* Returns the menu tree for a logged-in or a guest user.
    Each menu is cached in Redis with no expiry; a reseed should clear the cache. */
    static async DoGetMenu(User: UserData): Promise<MenuItem[]> {
        const isAuthenticated = User.auth === true;
        const cacheKey = GetMenuCacheKey(isAuthenticated);
        // Returns the cached menu. A Redis failure falls through to the database
        try {
            const cached = await RedisCaching.Get(cacheKey);
            if (cached) {
                return JSON.parse(cached) as MenuItem[];
            }
        } catch (error) {
            await Logger.Error(`Menu cache read failed for '${cacheKey}'.`, error);
        }

        const pool = await ConnectionPool;

        const SubQuery = isAuthenticated ?
            `AND (access_type = ${MenuAccessType.Authenticated} OR
            access_type = ${MenuAccessType.Common})` :
            `AND (access_type = ${MenuAccessType.NonAuthenticated} OR
            access_type = ${MenuAccessType.Common})`;

        const [rows] = await pool.query<MenuRow[]>(`
            SELECT id, label, icon, route, parent_id, display_order
            FROM t_menu_master
            WHERE active = 1
            ${SubQuery}
            ORDER BY display_order ASC
        `);

        const menuMap = new Map<number, MenuItem>();
        const rootMenus: MenuItem[] = [];

        // Creates every menu item
        for (const row of rows) {
            menuMap.set(row.id, {
                id: row.id,
                label: row.label,
                icon: row.icon,
                route: row.route,
                submenu: []
            });
        }

        // Attaches each item to its parent to build the tree
        for (const row of rows) {
            const menuItem = menuMap.get(row.id)!;

            if (row.parent_id === null) {
                rootMenus.push(menuItem);
            } else {
                const parentMenu = menuMap.get(row.parent_id);

                if (parentMenu) {
                    parentMenu.submenu.push(menuItem);
                }
            }
        }

        // Caches the menu. A failed write only means the next call rebuilds it
        try {
            await RedisCaching.Add(cacheKey, JSON.stringify(rootMenus));
        } catch (error) {
            await Logger.Error(`Menu cache write failed for '${cacheKey}'.`, error);
        }

        return rootMenus;
    }


    /* Checks that the dataset exists, belongs to the user and has the expected active state.
    Returns the dataset id, or an error message for the caller to send back. */
    static async ResolveDatasetOwnership(DatasetUid: string, UserId: number, IsActive: Status): Promise<number | string> {
        if (!DatasetUid || !IsValidUuid(DatasetUid)) {
            return "A valid dataset identifier is required.";
        }

        const pool = await ConnectionPool;

        const [ownerRows] = await pool.query<DatasetOwnerIdRow[]>(
            `SELECT id, created_by, is_active
             FROM T_DATASET
             WHERE dataset_uid = ?
             LIMIT 1`,
            [DatasetUid]
        );

        if (ownerRows.length === 0) {
            return "Dataset not found.";
        }

        let dataset = ownerRows[0];

        if (Number(dataset.created_by) !== Number(UserId)) {
            return "You do not have access to this dataset.";
        }

        if (dataset.is_active !== IsActive && IsActive === Status.Active) {
            return "Dataset is permanently deleted or in the recycle bin.";
        }

        if (dataset.is_active !== IsActive && IsActive === Status.Inactive) {
            return "Dataset is currently active.";
        }

        return Number(dataset.id);
    }


    /* Checks that the dataset version exists, belongs to the user and has the expected active state.
    Returns the version row, or an error message for the caller to send back. */
    static async ResolveDatasetVersionOwnership(DatasetId: number, DatasetVersion: number, UserId: number, IsActive: Status): Promise<DatasetVersionRow | string> {
        if (!Number.isInteger(DatasetVersion) || DatasetVersion <= 0) {
            return "A valid dataset version is required.";
        }

        const pool = await ConnectionPool;

        // Reads the version whatever its active state, so a deleted one gets its own message
        const [versionRows] = await pool.query<DatasetVersionRow[]>(
            `SELECT id, dataset_id, is_processed, processing_status, processing_completed_on, created_by, is_active
             FROM T_DATASET_VERSION
             WHERE dataset_id = ? AND version = ?
             LIMIT 1`,
            [DatasetId, DatasetVersion]
        );

        if (versionRows.length === 0) {
            return "Dataset version not found.";
        }

        const version = versionRows[0];

        if (Number(version.created_by) !== Number(UserId)) {
            return "You do not have access to this dataset version.";
        }

        if (version.is_active !== IsActive && IsActive === Status.Active) {
            return "Dataset version is deleted.";
        }

        if (version.is_active !== IsActive && IsActive === Status.Inactive) {
            return "Dataset version is currently active.";
        }

        return version;
    }


    /* Returns the active dropdown values of one dropdown type from T_DROPDOWN.
    A value's description, when it has one, becomes its hoverText. */
    static async GetDropdownList(DropdownType: DropdownTypeMaster): Promise<Dropdown[]> {
        const pool = await ConnectionPool;

        const [rows] = await pool.query<DropdownRow[]>(
            `SELECT dropdown_enum, dropdown_name, dropdown_description
             FROM T_DROPDOWN
             WHERE dropdown_type = ? AND is_active = ?
             ORDER BY id`,
            [DropdownType, Status.Active]
        );

        // Maps each row to a dropdown item; an empty description gets no hoverText
        return rows.map((row) => {
            const item: Dropdown = { id: row.dropdown_enum, text: row.dropdown_name };
            const description = row.dropdown_description?.trim();
            if (description) {
                item.hoverText = description;
            }
            return item;
        });
    }

    /* Returns the name of an active T_DROPDOWN value of the given type, or null if there is none. */
    static async GetActiveDropdownName(DropdownType: DropdownTypeMaster, DropdownEnum: string | null): Promise<string | null> {
        if (!DropdownEnum) {
            return null;
        }

        const pool = await ConnectionPool;

        const [rows] = await pool.query<DropdownRow[]>(
            `SELECT dropdown_name
             FROM T_DROPDOWN
             WHERE dropdown_type = ? AND dropdown_enum = ? AND is_active = ?
             LIMIT 1`,
            [DropdownType, DropdownEnum, Status.Active]
        );

        return rows.length > 0 ? rows[0].dropdown_name : null;
    }
}
