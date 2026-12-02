import { getRedisClient, isRedisConnected } from "../config/redis.js";

/**
 * Centralized, production-tuned TTL configuration (in seconds).
 * Prevents magic numbers and ensures consistent cache durations across controllers.
 */
export const CACHE_TTLS = {
  ADMIN_STATS: 30,             // Admin Overview summary metrics: 30s
  INJECTION_SUBSTATIONS: 60,   // Injection substations & topology: 60s
  ALL_FEEDERS: 30,             // Power Control authorized feeder list: 30s
  FEEDER_METADATA: 60,         // Feeder names/configuration: 60s
  POWER_ALL_STATUS: 15,        // All-status grid operational snapshot: 15s
  POWER_STATUS: 5,             // Specific feeder status: 5s (event-driven invalidation)
  POWER_HISTORY: 30,           // Historical operational events & summaries: 30s
  PREDICTIONS: 60,             // Risk predictions: 60s
  COUNTRIES: 3600,             // Geographic reference: 1 hour
  STATES: 3600                 // Geographic reference: 1 hour
};

/**
 * Cache metrics for observability
 */
const metrics = {
  hits: 0,
  misses: 0,
  sets: 0,
  deletes: 0,
  errors: 0
};

/**
 * Build a tenant-scoped cache key.
 * Enforces multi-tenant isolation: every tenant query must include tenantId.
 * @param {string|mongoose.Types.ObjectId} tenantId - Company ID or "global" for platform-owner
 * @param {string} resource - Entity/domain (e.g. "admin-stats", "feeders", "predictions")
 * @param {...string} parts - Additional scope dimensions (e.g. role, userId, queryHash)
 * @returns {string}
 */
export const buildTenantKey = (tenantId, resource, ...parts) => {
  const safeTenant = tenantId ? String(tenantId).trim() : "unscoped";
  const sanitizedParts = parts.filter(Boolean).map((p) => String(p).trim());
  return ["nikola", safeTenant, resource, ...sanitizedParts].join(":");
};

/**
 * Build a global cache key (for non-tenant resources like active countries or system flags).
 * @param {string} resource 
 * @param {...string} parts 
 * @returns {string}
 */
export const buildGlobalKey = (resource, ...parts) => {
  const sanitizedParts = parts.filter(Boolean).map((p) => String(p).trim());
  return ["nikola", "global", resource, ...sanitizedParts].join(":");
};

/**
 * Check if caching is currently available and healthy
 * @returns {boolean}
 */
export const isAvailable = () => {
  return isRedisConnected();
};

/**
 * Get cached item by key
 * @param {string} key 
 * @returns {Promise<any|null>}
 */
export const get = async (key) => {
  if (!isRedisConnected()) {
    metrics.misses++;
    return null;
  }

  const client = getRedisClient();
  if (!client) return null;

  try {
    const raw = await client.get(key);
    if (!raw) {
      metrics.misses++;
      console.log(`[Cache] MISS: ${key}`);
      return null;
    }

    try {
      const parsed = JSON.parse(raw);
      metrics.hits++;
      console.log(`[Cache] HIT: ${key}`);
      return parsed;
    } catch (parseError) {
      console.warn(`[Cache] Corrupted JSON in key "${key}". Evicting: ${parseError.message}`);
      metrics.errors++;
      // Delete corrupted entry so it doesn't cause repeated errors
      await client.del(key).catch(() => {});
      return null;
    }
  } catch (redisError) {
    metrics.errors++;
    console.warn(`[Cache] Get error on key "${key}" (falling back to DB): ${redisError.message}`);
    return null;
  }
};

/**
 * Set item in cache with TTL
 * @param {string} key 
 * @param {any} value 
 * @param {number} ttlSeconds 
 * @returns {Promise<boolean>}
 */
export const set = async (key, value, ttlSeconds = 60) => {
  if (!isRedisConnected() || value === undefined || value === null) {
    return false;
  }

  const client = getRedisClient();
  if (!client) return false;

  try {
    const serialized = JSON.stringify(value);
    const ttl = Math.max(1, Math.floor(ttlSeconds));
    await client.set(key, serialized, "EX", ttl);
    metrics.sets++;
    console.log(`[Cache] Data stored successfully: ${key} (TTL: ${ttl}s)`);
    return true;
  } catch (redisError) {
    metrics.errors++;
    console.warn(`[Cache] Set error on key "${key}": ${redisError.message}`);
    return false;
  }
};

/**
 * Delete one or more keys from cache
 * @param {string|string[]} keys 
 * @returns {Promise<number>}
 */
export const del = async (keys) => {
  if (!isRedisConnected() || !keys) {
    return 0;
  }

  const client = getRedisClient();
  if (!client) return 0;

  try {
    const keyList = Array.isArray(keys) ? keys.filter(Boolean) : [keys];
    if (keyList.length === 0) return 0;
    
    const count = await client.del(...keyList);
    metrics.deletes += count;
    console.log(`[Cache] Evicted ${count} key(s): ${keyList.join(", ")}`);
    return count;
  } catch (redisError) {
    metrics.errors++;
    console.warn(`[Cache] Del error: ${redisError.message}`);
    return 0;
  }
};

/**
 * Invalidate keys matching a pattern safely using SCAN (never blocking KEYS)
 * @param {string} pattern - e.g. "nikola:company123:*"
 * @returns {Promise<number>}
 */
export const delByPattern = async (pattern) => {
  if (!isRedisConnected() || !pattern) {
    return 0;
  }

  const client = getRedisClient();
  if (!client) return 0;

  try {
    let totalDeleted = 0;
    const stream = client.scanStream({
      match: pattern,
      count: 100
    });

    return new Promise((resolve) => {
      stream.on("data", async (keys = []) => {
        if (keys.length > 0) {
          stream.pause();
          try {
            const pipeline = client.pipeline();
            keys.forEach((k) => pipeline.unlink(k));
            await pipeline.exec();
            totalDeleted += keys.length;
            metrics.deletes += keys.length;
          } catch (delErr) {
            console.warn(`[Cache] Error unlinking batch: ${delErr.message}`);
          } finally {
            stream.resume();
          }
        }
      });

      stream.on("end", () => {
        if (totalDeleted > 0) {
          console.log(`[Cache] Pattern eviction complete: ${pattern} (${totalDeleted} key(s) removed)`);
        }
        resolve(totalDeleted);
      });

      stream.on("error", (err) => {
        metrics.errors++;
        console.warn(`[Cache] Scan error for pattern "${pattern}": ${err.message}`);
        resolve(totalDeleted);
      });
    });
  } catch (error) {
    metrics.errors++;
    console.warn(`[Cache] delByPattern error: ${error.message}`);
    return 0;
  }
};

/**
 * Cache-aside execution wrapper:
 * 1. Checks cache
 * 2. On miss or Redis outage, executes fetcher()
 * 3. Caches successful result
 * 4. Returns result
 * @param {string} key 
 * @param {Function} fetcher - Async function to fetch from MongoDB/source of truth
 * @param {number} ttlSeconds 
 * @returns {Promise<any>}
 */
export const getOrSet = async (key, fetcher, ttlSeconds = 60) => {
  const cached = await get(key);
  if (cached !== null) {
    return cached;
  }

  const freshData = await fetcher();
  
  if (freshData !== null && freshData !== undefined) {
    // Write in background; do not let Redis write failures block API response
    set(key, freshData, ttlSeconds).catch(() => {});
  }

  return freshData;
};

/**
 * Retrieve cache metrics for observability
 * @returns {object}
 */
export const getMetrics = () => {
  const total = metrics.hits + metrics.misses;
  const hitRate = total > 0 ? Number(((metrics.hits / total) * 100).toFixed(2)) : 0;
  return {
    ...metrics,
    hitRatePercent: hitRate,
    isRedisConnected: isRedisConnected()
  };
};

/**
 * Reset cache metrics (for test assertions)
 */
export const resetMetrics = () => {
  metrics.hits = 0;
  metrics.misses = 0;
  metrics.sets = 0;
  metrics.deletes = 0;
  metrics.errors = 0;
};

/**
 * Invalidate all affected caches for a tenant when a power operation,
 * feeder assignment, or feeder topology change occurs.
 * Multi-tenant safe: only affects the targeted company/tenant.
 * @param {string|mongoose.Types.ObjectId} tenantId 
 * @param {string|string[]} [feederIds] - Optional specific feeder IDs
 * @returns {Promise<number>}
 */
export const invalidateTenantPowerAndAdminCaches = async (tenantId, feederIds = null) => {
  if (!tenantId) return 0;
  const companyScope = String(tenantId).trim();

  const patterns = [
    buildTenantKey(companyScope, "admin-stats", "*"),
    buildTenantKey(companyScope, "all-feeders", "*"),
    buildTenantKey(companyScope, "injection-substations", "*"),
    buildTenantKey(companyScope, "power", "*"),
    buildTenantKey(companyScope, "feeders", "*")
  ];

  const results = await Promise.allSettled(patterns.map(p => delByPattern(p)));

  let totalEvicted = 0;
  results.forEach(r => {
    if (r.status === "fulfilled" && typeof r.value === "number") {
      totalEvicted += r.value;
    }
  });

  console.log(`[Cache] Multi-tenant invalidation for company ${companyScope}: ${totalEvicted} pattern(s) evicted`);
  return totalEvicted;
};

export default {
  CACHE_TTLS,
  buildTenantKey,
  buildGlobalKey,
  isAvailable,
  get,
  set,
  del,
  delByPattern,
  invalidateTenantPowerAndAdminCaches,
  getOrSet,
  getMetrics,
  resetMetrics
};
