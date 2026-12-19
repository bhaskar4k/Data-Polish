import { RedisConnection } from "../config/RedisConfig";
import { Logger } from "../log/Logger";

// Default expiry for every write
const RedisCacheTtlSeconds = Number(process.env.REDIS_CACHE_TTL_EXPIRY) || 2 * 60 * 60;

// Shared helpers for Redis reads and writes. Values are strings; JSON-encode objects first.
export class RedisCaching {
    /* Saves a value under the key; it expires after TtlSeconds, or RedisCacheTtlSeconds when none is given. */
    static async Add(Key: string, Value: string, TtlSeconds: number = RedisCacheTtlSeconds): Promise<void> {
        const redis = await RedisConnection;
        await redis.set(Key, Value, { EX: TtlSeconds });
    }

    /* Returns the value under the key, or null if it's missing or expired. */
    static async Get(Key: string): Promise<string | null> {
        const redis = await RedisConnection;
        return await redis.get(Key);
    }

    /* Adds a member to the set under the key and resets the set's expiry to TtlSeconds, or RedisCacheTtlSeconds when none is given. */
    static async AddToSet(Key: string, Member: string, TtlSeconds: number = RedisCacheTtlSeconds): Promise<void> {
        const redis = await RedisConnection;
        await redis.sAdd(Key, Member);
        await redis.expire(Key, TtlSeconds);
    }

    /* Returns how many members the set has; 0 if it doesn't exist. */
    static async CountSet(Key: string): Promise<number> {
        const redis = await RedisConnection;
        return await redis.sCard(Key);
    }

    /* Returns the JSON list cached under Key, or null if it's missing, expired or Redis can't be read
    (the failure is logged, so the caller just loads it from the database). */
    static async GetCachedList<T>(Key: string): Promise<T[] | null> {
        try {
            const cached = await RedisCaching.Get(Key);
            return cached ? (JSON.parse(cached) as T[]) : null;
        } catch (error) {
            await Logger.Error(`Cache read failed for '${Key}'.`, error);
            return null;
        }
    }

    /* Deletes one or more keys and returns how many were removed. */
    static async Delete(Keys: string | string[]): Promise<number> {
        const keys = Array.isArray(Keys) ? Keys : [Keys];

        if (keys.length === 0) {
            return 0;
        }

        const redis = await RedisConnection;
        return await redis.del(keys);
    }
}
