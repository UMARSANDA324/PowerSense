import { initRedis, isRedisConnected, closeRedis, sanitizeRedisUrl } from "../config/redis.js";
import cacheService, { buildTenantKey, buildGlobalKey } from "../services/cacheService.js";

async function runRealCachingAudit() {
  console.log("\n========================================================");
  console.log("   NIKOLA REAL REDIS CACHING AUDIT & VERIFICATION");
  console.log("========================================================\n");

  // Step 1: Initialize real Redis connection
  const client = await initRedis();

  if (!client || !isRedisConnected()) {
    console.error("❌ FATAL: Redis failed to connect.");
    process.exit(1);
  }

  console.log("\n--- [Phase 1: Basic Protocol Verification] ---");
  const pong = await client.ping();
  console.log(`PING command output: ${pong}`);
  if (pong !== "PONG") {
    throw new Error(`Expected PONG, received: ${pong}`);
  }

  console.log("\n--- [Phase 2: SET / GET / DELETE Integrity] ---");
  const testKey = "nikola:test:audit_" + Date.now();
  const testPayload = {
    test: true,
    service: "Nikola Caching Engine",
    timestamp: new Date().toISOString()
  };

  await cacheService.set(testKey, testPayload, 30);
  const retrieved = await cacheService.get(testKey);

  if (!retrieved || retrieved.service !== testPayload.service) {
    throw new Error("Retrieved payload does not match stored value!");
  }
  console.log("Payload verification: MATCHES EXACTLY");

  await cacheService.del(testKey);
  const afterDel = await cacheService.get(testKey);
  if (afterDel !== null) {
    throw new Error("Key was not evicted!");
  }
  console.log("Key cleanup verification: CONFIRMED DELETED");

  console.log("\n--- [Phase 3: Real Application Caching Flow (MISS -> STORE -> HIT)] ---");
  const tenantId = "66a01234567890abcdef0001";
  const appCacheKey = buildTenantKey(tenantId, "admin-stats", "admin", "feeder_11kv_main");

  // Ensure clean slate
  await cacheService.del(appCacheKey);

  let sourceDbQueryCount = 0;
  const mockDbStatsFetcher = async () => {
    sourceDbQueryCount++;
    return {
      totalUsers: 14820,
      pendingReports: 7,
      totalReports: 1250,
      powerStatus: { status: "on", isActive: true, message: "System operational" }
    };
  };

  console.log("\n>> Executing Request 1 (Expecting MISS):");
  const req1Result = await cacheService.getOrSet(appCacheKey, mockDbStatsFetcher, 30);
  console.log("Request 1 DB fetches executed:", sourceDbQueryCount);
  if (sourceDbQueryCount !== 1) {
    throw new Error("Expected 1 DB fetch on cache miss!");
  }

  console.log("\n>> Executing Request 2 (Expecting HIT from Redis):");
  const req2Result = await cacheService.getOrSet(appCacheKey, mockDbStatsFetcher, 30);
  console.log("Request 2 DB fetches executed:", sourceDbQueryCount);
  if (sourceDbQueryCount !== 1) {
    throw new Error("Expected zero additional DB fetches on cache hit!");
  }

  if (JSON.stringify(req1Result) !== JSON.stringify(req2Result)) {
    throw new Error("Cached response does not match source response!");
  }
  console.log("Response identity verification: 100% IDENTICAL");

  console.log("\n--- [Phase 4: Invalidation Verification] ---");
  const pattern = buildTenantKey(tenantId, "admin-stats", "*");
  console.log(`>> Invalidating pattern: ${pattern}`);
  await cacheService.delByPattern(pattern);

  console.log("\n>> Executing Request 3 (Expecting MISS after invalidation):");
  const req3Result = await cacheService.getOrSet(appCacheKey, mockDbStatsFetcher, 30);
  console.log("Total DB fetches executed:", sourceDbQueryCount);
  if (sourceDbQueryCount !== 2) {
    throw new Error("Expected second DB fetch after cache invalidation!");
  }

  // Cleanup
  await cacheService.del(appCacheKey);

  console.log("\n--- [Phase 5: Observability & Metrics] ---");
  const metrics = cacheService.getMetrics();
  console.log("Final Cache Metrics:", metrics);

  await closeRedis();

  console.log("\n========================================================");
  console.log("   🎉 ALL REAL REDIS CACHING TESTS PASSED 100%!");
  console.log("========================================================\n");
}

runRealCachingAudit().catch((err) => {
  console.error("❌ Verification failed:", err);
  process.exit(1);
});
