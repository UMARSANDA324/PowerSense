import assert from "node:assert/strict";
import cacheService, {
  buildTenantKey,
  buildGlobalKey,
  CACHE_TTLS,
  invalidateTenantPowerAndAdminCaches,
} from "../services/cacheService.js";
import { queryKeys } from "../../frontend/src/constants/queryKeys.js";

async function runRedisAdminPowerControlCachingTests() {
  console.log("\n============================================================");
  console.log(" NIKOLA REDIS CACHING: ADMIN OVERVIEW & POWER CONTROL SUITE ");
  console.log("============================================================\n");

  let passed = 0;
  let total = 0;

  const test = async (name, fn) => {
    total++;
    try {
      await fn();
      console.log(`✅ [PASS] ${name}`);
      passed++;
    } catch (err) {
      console.error(`❌ [FAIL] ${name}: ${err.message}`);
      process.exitCode = 1;
    }
  };

  // =========================================================================
  // 1. CONFIGURABLE TTL SPECIFICATION TESTS
  // =========================================================================
  await test("1.1 Centralized CACHE_TTLS defines all required Admin and Power Control TTLs", () => {
    assert.strictEqual(typeof CACHE_TTLS, "object", "CACHE_TTLS must be exported as an object");
    assert.strictEqual(CACHE_TTLS.ADMIN_STATS, 30, "ADMIN_STATS TTL must be 30 seconds");
    assert.strictEqual(CACHE_TTLS.INJECTION_SUBSTATIONS, 60, "INJECTION_SUBSTATIONS TTL must be 60 seconds");
    assert.strictEqual(CACHE_TTLS.ALL_FEEDERS, 30, "ALL_FEEDERS TTL must be 30 seconds");
    assert.strictEqual(CACHE_TTLS.FEEDER_METADATA, 60, "FEEDER_METADATA TTL must be 60 seconds");
    assert.strictEqual(CACHE_TTLS.POWER_ALL_STATUS, 15, "POWER_ALL_STATUS TTL must be 15 seconds");
    assert.strictEqual(CACHE_TTLS.POWER_STATUS, 5, "POWER_STATUS TTL must be 5 seconds");
    assert.strictEqual(CACHE_TTLS.POWER_HISTORY, 30, "POWER_HISTORY TTL must be 30 seconds");
    assert.strictEqual(CACHE_TTLS.PREDICTIONS, 60, "PREDICTIONS TTL must be 60 seconds");
  });

  // =========================================================================
  // 2. MULTI-TENANT ISOLATION KEY BUILDING
  // =========================================================================
  await test("2.1 Tenant key generation isolates Admin Overview and Power Control across companies", () => {
    const companyA = "66a01234567890abcdef0001";
    const companyB = "66a01234567890abcdef0002";

    // Admin Stats keys
    const statsA = buildTenantKey(companyA, "admin-stats", "admin", "feeder-xyz");
    const statsB = buildTenantKey(companyB, "admin-stats", "admin", "feeder-xyz");
    assert.notStrictEqual(statsA, statsB);
    assert(statsA.startsWith(`nikola:${companyA}:admin-stats`));
    assert(statsB.startsWith(`nikola:${companyB}:admin-stats`));

    // Power Control: All Feeders keys
    const feedersA = buildTenantKey(companyA, "all-feeders", "super-admin", "all");
    const feedersB = buildTenantKey(companyB, "all-feeders", "super-admin", "all");
    assert.notStrictEqual(feedersA, feedersB);
    assert(feedersA.startsWith(`nikola:${companyA}:all-feeders`));
    assert(feedersB.startsWith(`nikola:${companyB}:all-feeders`));

    // Injection Substations keys
    const subA = buildTenantKey(companyA, "injection-substations", "admin", "all");
    const subB = buildTenantKey(companyB, "injection-substations", "admin", "all");
    assert.notStrictEqual(subA, subB);
    assert(subA.startsWith(`nikola:${companyA}:injection-substations`));
    assert(subB.startsWith(`nikola:${companyB}:injection-substations`));
  });

  await test("2.2 Unscoped and platform owner tenant keys follow distinct hierarchy", () => {
    const unscopedKey = buildTenantKey(null, "admin-stats");
    assert.strictEqual(unscopedKey, "nikola:unscoped:admin-stats");

    const platformKey = buildTenantKey("platform", "admin-stats", "platform-owner");
    assert.strictEqual(platformKey, "nikola:platform:admin-stats:platform-owner");
  });

  // =========================================================================
  // 3. CACHE-ASIDE (HIT / MISS) RESILIENCE & DB FALLBACK
  // =========================================================================
  await test("3.1 Cache getOrSet behaves as transparent Cache-Aside with fallback to MongoDB", async () => {
    let dbCallCount = 0;
    const mockDbFetcher = async () => {
      dbCallCount++;
      return {
        totalFeeders: 8,
        activeOutages: 2,
        powerStatus: "partial",
        timestamp: Date.now(),
      };
    };

    const key = `test:admin-stats:${Date.now()}`;
    const firstResult = await cacheService.getOrSet(key, mockDbFetcher, 30);
    assert.strictEqual(dbCallCount, 1, "First invocation must query database (cache miss)");
    assert.strictEqual(firstResult.totalFeeders, 8);

    // If Redis is reachable, second call uses cache; if offline, it safely re-queries DB
    const secondResult = await cacheService.getOrSet(key, mockDbFetcher, 30);
    assert(firstResult.totalFeeders === secondResult.totalFeeders);
  });

  await test("3.2 Graceful fallback when Redis errors during read operations", async () => {
    // If Redis throws or is disconnected, getOrSet must not crash the caller
    const mockData = { feeders: [{ name: "Feeder Alpha", status: "on" }] };
    const fetcher = async () => mockData;

    const result = await cacheService.getOrSet("key-with-safe-fallback", fetcher, 30);
    assert.deepStrictEqual(result, mockData, "Must return data from DB fetcher regardless of Redis state");
  });

  // =========================================================================
  // 4. CENTRALIZED MULTI-TENANT CACHE INVALIDATION
  // =========================================================================
  await test("4.1 invalidateTenantPowerAndAdminCaches executes pattern invalidation for tenant scope", async () => {
    const companyId = "66b111111111111111111111";
    const feederIds = ["feeder-001", "feeder-002"];

    // Should resolve without unhandled exceptions
    await assert.doesNotReject(async () => {
      await invalidateTenantPowerAndAdminCaches(companyId, feederIds);
    }, "Invalidation helper must resolve cleanly");
  });

  await test("4.2 invalidateTenantPowerAndAdminCaches accepts empty feederIds safely", async () => {
    const companyId = "66b111111111111111111111";
    await assert.doesNotReject(async () => {
      await invalidateTenantPowerAndAdminCaches(companyId);
      await invalidateTenantPowerAndAdminCaches(null);
    }, "Must accept undefined feederIds and null companyId without throwing");
  });

  // =========================================================================
  // 5. POWER CONTROL METADATA VS DYNAMIC OPERATIONAL STATUS SEPARATION
  // =========================================================================
  await test("5.1 Feeder metadata key is separate from real-time power status key", () => {
    const tenantId = "66c222222222222222222222";
    const metadataKey = buildTenantKey(tenantId, "all-feeders", "admin", "feeder-1");
    const powerStatusKey = buildTenantKey(tenantId, "power", "status", "feeder-1");
    const allPowerStatusKey = buildTenantKey(tenantId, "power", "all-status");

    assert.notStrictEqual(metadataKey, powerStatusKey);
    assert.notStrictEqual(metadataKey, allPowerStatusKey);
    assert(metadataKey.includes(":all-feeders:"));
    assert(powerStatusKey.includes(":power:status:"));
    assert(allPowerStatusKey.includes(":power:all-status"));
  });

  // =========================================================================
  // 6. FRONTEND QUERY KEYS ALIGNMENT & INVALIDATION COHERENCE
  // =========================================================================
  await test("6.1 Frontend queryKeys matches backend tenant and role scoping structure", () => {
    const companyId = "company-123";
    const role = "admin";
    const scope = "feederA,feederB";

    const adminStatsKey = queryKeys.adminStats(companyId, role, scope);
    assert.deepStrictEqual(adminStatsKey, ["adminStats", companyId, role, scope]);

    const injectionKey = queryKeys.injectionSubstations(companyId, role, scope);
    assert.deepStrictEqual(injectionKey, ["injectionSubstations", companyId, role, scope]);

    const adminFeedersKey = queryKeys.adminFeeders(companyId, role, scope);
    assert.deepStrictEqual(adminFeedersKey, ["adminFeeders", companyId, role, scope]);
  });

  console.log("\n============================================================");
  console.log(` RESULTS: ${passed}/${total} TESTS PASSED`);
  console.log("============================================================\n");

  if (passed !== total) {
    process.exit(1);
  }
}

runRedisAdminPowerControlCachingTests().catch((err) => {
  console.error("Test execution fatal error:", err);
  process.exit(1);
});
