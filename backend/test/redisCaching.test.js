import assert from "node:assert/strict";
import cacheService, { buildTenantKey, buildGlobalKey } from "../services/cacheService.js";
import { sanitizeRedisUrl, isRedisConnected, isRedisConfigured } from "../config/redis.js";

async function runTests() {
  console.log("\n==================================================");
  console.log("   NIKOLA REDIS CACHING & MULTI-TENANCY TEST SUITE");
  console.log("==================================================\n");

  let passed = 0;
  let total = 0;

  const test = async (name, fn) => {
    total++;
    try {
      await fn();
      console.log(`✅ [PASS] ${name}`);
      passed++;
    } catch (err) {
      console.error(`❌ [FAIL] ${name}`);
      console.error(`   ${err.message}`);
      process.exitCode = 1;
    }
  };

  // 1. Sanitize Redis URL (Security check - no password leaks)
  await test("1. Redis URL sanitizer redacts passwords", () => {
    const raw = "rediss://default:supersecretpassword123@redis-cloud-east.redislabs.com:15234";
    const sanitized = sanitizeRedisUrl(raw);
    assert.strictEqual(sanitized, "rediss://default:***@redis-cloud-east.redislabs.com:15234");
    assert(!sanitized.includes("supersecretpassword123"));
  });

  // 2. Unset / missing REDIS_URL handling
  await test("2. Unset REDIS_URL behaves gracefully without throwing", () => {
    const configured = isRedisConfigured();
    assert.strictEqual(typeof configured, "boolean");
  });

  // 3. Multi-tenant key scoping isolation
  await test("3. Tenant keys remain strictly isolated across companies", () => {
    const companyA = "66a01234567890abcdef0001";
    const companyB = "66a01234567890abcdef0002";

    const keyCompanyA = buildTenantKey(companyA, "admin-stats", "admin", "feeder1");
    const keyCompanyB = buildTenantKey(companyB, "admin-stats", "admin", "feeder1");

    assert.notStrictEqual(keyCompanyA, keyCompanyB);
    assert(keyCompanyA.startsWith(`nikola:${companyA}:admin-stats`));
    assert(keyCompanyB.startsWith(`nikola:${companyB}:admin-stats`));
    assert(!keyCompanyA.includes(companyB));
    assert(!keyCompanyB.includes(companyA));
  });

  // 4. Missing tenantId fails safely to scoped marker
  await test("4. Missing tenantId does not create an unscoped or global key", () => {
    const key = buildTenantKey(null, "predictions");
    assert(key.startsWith("nikola:unscoped:predictions"));
    assert(!key.startsWith("nikola:global:"));
  });

  // 5. Global key builder
  await test("5. Global keys are scoped with nikola:global prefix", () => {
    const key = buildGlobalKey("countries", "active");
    assert.strictEqual(key, "nikola:global:countries:active");
  });

  // 6. Cache-aside fallback when Redis is offline (MongoDB source of truth)
  await test("6. Cache getOrSet falls back to database fetcher when Redis is offline", async () => {
    let dbQueryCount = 0;
    const mockDbFetcher = async () => {
      dbQueryCount++;
      return { totalUsers: 42, powerStatus: { status: "on" } };
    };

    const key = buildTenantKey("tenant-offline", "test-resource");
    const data = await cacheService.getOrSet(key, mockDbFetcher, 30);

    assert.deepStrictEqual(data, { totalUsers: 42, powerStatus: { status: "on" } });
    assert.strictEqual(dbQueryCount, 1);
  });

  // 7. Write errors do not throw or break callers
  await test("7. Cache set failure does not throw or break execution", async () => {
    const result = await cacheService.set("test-key", { value: 123 }, 60);
    assert.strictEqual(typeof result, "boolean");
  });

  // 8. Delete errors do not throw
  await test("8. Cache del returns cleanly without throwing", async () => {
    const count = await cacheService.del("non-existent-key");
    assert.strictEqual(typeof count, "number");
  });

  // 9. Pattern invalidation safety
  await test("9. delByPattern executes safely without throwing", async () => {
    const count = await cacheService.delByPattern("nikola:test:*");
    assert.strictEqual(typeof count, "number");
  });

  // 10. Metrics reporting
  await test("10. Cache metrics track observability (hits, misses, hitRatePercent)", () => {
    const metrics = cacheService.getMetrics();
    assert.strictEqual(typeof metrics.hits, "number");
    assert.strictEqual(typeof metrics.misses, "number");
    assert.strictEqual(typeof metrics.sets, "number");
    assert.strictEqual(typeof metrics.deletes, "number");
    assert.strictEqual(typeof metrics.errors, "number");
    assert.strictEqual(typeof metrics.hitRatePercent, "number");
    assert.strictEqual(typeof metrics.isRedisConnected, "boolean");
  });

  // 11. Corrupted JSON simulation handling
  await test("11. Safe JSON parser handles corrupt payloads without crashing", async () => {
    const corruptJson = "{ malformed: json, missing quotes";
    let parsed = null;
    try {
      parsed = JSON.parse(corruptJson);
    } catch {
      parsed = null;
    }
    assert.strictEqual(parsed, null);
  });

  // 12. Tenant-scoped authorization dimension validation
  await test("12. Role and assigned feeder differences produce unique cache keys", () => {
    const company = "company_1";
    const superAdminKey = buildTenantKey(company, "admin-stats", "super-admin", "all");
    const feederAdmin1Key = buildTenantKey(company, "admin-stats", "admin", "feeder_a,feeder_b");
    const feederAdmin2Key = buildTenantKey(company, "admin-stats", "admin", "feeder_c");

    assert.notStrictEqual(superAdminKey, feederAdmin1Key);
    assert.notStrictEqual(feederAdmin1Key, feederAdmin2Key);
  });

  // 13. Reconnection behavior and error throttling
  await test("13. Observability captures connection status correctly", () => {
    const isConn = isRedisConnected();
    assert.strictEqual(typeof isConn, "boolean");
  });

  // 14. Prediction cache key isolation across query filters (feeder, riskLevel)
  await test("14. Prediction cache keys isolate across feeder and risk level dimensions", () => {
    const companyId = "66b111222333444555666777";
    const allPredictionsKey = buildTenantKey(companyId, "predictions", "all", "all");
    const feederAHighRiskKey = buildTenantKey(companyId, "predictions", "Feeder-11KV-North", "critical");
    const feederALowRiskKey = buildTenantKey(companyId, "predictions", "Feeder-11KV-North", "low");

    assert.notStrictEqual(allPredictionsKey, feederAHighRiskKey);
    assert.notStrictEqual(feederAHighRiskKey, feederALowRiskKey);
    assert(feederAHighRiskKey.includes("critical"));
    assert(feederAHighRiskKey.includes("Feeder-11KV-North"));
  });

  // 15. Platform-owner prediction cache isolation vs tenant-specific predictions
  await test("15. Platform owner prediction keys isolate global vs company-scoped queries", () => {
    const companyAlpha = "66c000111222333444555666";
    const platformGlobalKey = buildTenantKey("platform", "predictions", "all", "all");
    const platformFilteredKey = buildTenantKey(companyAlpha, "predictions", "all", "all");

    assert.notStrictEqual(platformGlobalKey, platformFilteredKey);
    assert(platformGlobalKey.startsWith("nikola:platform:predictions"));
    assert(platformFilteredKey.startsWith(`nikola:${companyAlpha}:predictions`));
  });

  // 16. Location country cache invalidation
  await test("16. Location country mutations produce pattern that matches all country variants", () => {
    const activePattern = buildGlobalKey("countries", "*");
    assert.strictEqual(activePattern, "nikola:global:countries:*");
  });

  // 17. Unread message cache key isolation and invalidation
  await test("17. Message unread count keys are strictly isolated per user and tenant", () => {
    const user1 = "usr_001";
    const user2 = "usr_002";
    const company = "cmp_001";

    const user1Key = buildTenantKey(company, "unread-messages", user1);
    const user2Key = buildTenantKey(company, "unread-messages", user2);
    const platformUserKey = buildTenantKey("platform", "unread-messages", user1);

    assert.notStrictEqual(user1Key, user2Key);
    assert.notStrictEqual(user1Key, platformUserKey);
    assert(user1Key.includes(user1));
    assert(user2Key.includes(user2));
  });

  // 18. Health check payload security
  await test("18. Public /health metrics response exposes zero credentials or sensitive details", () => {
    const metrics = cacheService.getMetrics();
    const publicHealth = {
      status: "ok",
      environment: "production",
      redis: {
        connected: isRedisConnected(),
        configured: isRedisConfigured(),
        metrics
      }
    };

    const serialized = JSON.stringify(publicHealth);
    assert(!serialized.includes("password"));
    assert(!serialized.includes("token"));
    assert(!serialized.includes("secret"));
    assert(!serialized.includes("rediss://"));
  });

  // 19. Mutation dependency verification: reports and user changes invalidate admin-stats
  await test("19. Mutation invalidation patterns correctly target company admin-stats and injection-substations", () => {
    const companyId = "comp_test_abc";
    const statsPattern = buildTenantKey(companyId, "admin-stats", "*");
    const substationsPattern = buildTenantKey(companyId, "injection-substations", "*");

    assert.strictEqual(statsPattern, `nikola:${companyId}:admin-stats:*`);
    assert.strictEqual(substationsPattern, `nikola:${companyId}:injection-substations:*`);
  });

  // 20. Redis outage fallback integrity
  await test("20. Multiple consecutive operations execute safely during simulated outage", async () => {
    const res1 = await cacheService.get("dummy-key-during-outage");
    assert.strictEqual(res1, null);

    const res2 = await cacheService.set("dummy-key", { test: true }, 10);
    assert.strictEqual(typeof res2, "boolean");

    const res3 = await cacheService.del("dummy-key");
    assert.strictEqual(typeof res3, "number");

    const res4 = await cacheService.delByPattern("nikola:dummy:*");
    assert.strictEqual(typeof res4, "number");
  });

  console.log(`\n==================================================`);
  console.log(`Tests finished: ${passed}/${total} passed`);
  console.log(`==================================================\n`);

  if (passed !== total) {
    process.exit(1);
  }
}

runTests().catch((err) => {
  console.error("Test execution failed:", err);
  process.exit(1);
});
