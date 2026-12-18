import { SeedTMenuMaster } from "./TMenuMasterSeeder";
import { SeedDefaultUserIntoTUserMaster } from "./TUserMasterDefaultUserSeeder";
import { SeedTDropdown } from "./TDropdownSeeder";
import { SeedTStorageMaster } from "./TStorageMasterSeeder";

/* Fills the master tables and the default admin user. */
export async function SeedTables(): Promise<void> {
    console.log("=====================================================");
    console.log(" Started :: Seeding Tables\n");

    await SeedTMenuMaster();
    await SeedDefaultUserIntoTUserMaster();
    await SeedTDropdown();
    await SeedTStorageMaster();

    console.log("\n Finished :: Seeding Tables");
    console.log("=====================================================\n");
}