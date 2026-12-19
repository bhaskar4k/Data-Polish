// All Redis cache keys are built here so their format stays in one place

/* Returns the menu cache key for logged-in or guest users. */
export function GetMenuCacheKey(IsAuthenticated: boolean): string {
    return IsAuthenticated ? "MENU-AUTH" : "MENU-NONAUTH";
}

/* Returns the cache key of the missing-value replacement strategy list. */
export function GetMissingValueReplacementStrategiesCacheKey(): string {
    return "STRATEGIES-MISSING-VALUE-REPLACEMENT";
}

/* Returns the cache key of the duplicate-handling strategy list. */
export function GetDuplicateHandlingStrategiesCacheKey(): string {
    return "STRATEGIES-DUPLICATE-HANDLING";
}

/* Returns the cache key of the duplicate keep-order list (which row "Keep by column" keeps). */
export function GetDuplicateKeepOrdersCacheKey(): string {
    return "OPTIONS-DUPLICATE-KEEP-ORDER";
}
