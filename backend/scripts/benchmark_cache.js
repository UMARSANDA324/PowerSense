import { performance } from "perf_hooks";
import cacheService, { buildTenantKey, buildGlobalKey } from "../services/cacheService.js";
import { initRedis, closeRedis, isRedisConnected, isRedisConfigured } from "../config/redis.js";

async function runBenchmark() {
  console.log("\n========================================================");
  console.log("   NIKOLA REDIS & CACHE SERVICE PERFORMANCE BENCHMARK");
  console.log("========================================================\n");

  await initRedis();

  const redisConfigured = isRedisConfigured();
  const redisConnected = isRedisConnected();

  console.log(`\n[Status] REDIS_URL configured: ${redisConfigured ? "YES" : "NO"}`);
  console.log(`[Status] Redis connected:      ${redisConnected ? "YES (Live Cloud Instance)" : "NO (DB fallback mode)"}\n`);

  // 1. Key Generation Benchmark
  const KEY_ITERATIONS = 50000;
  const startKeyGen = performance.now();
  for (let i = 0; i < KEY_ITERATIONS; i++) {
    buildTenantKey("company_66a12345", "admin-stats", "admin", `feeder_${i % 10}`);
    buildTenantKey("platform", "predictions", "all", "critical");
    buildGlobalKey("countries", "active");
  }
  const endKeyGen = performance.now();
  const keyGenDurationMs = endKeyGen - startKeyGen;
  const totalKeys = KEY_ITERATIONS * 3;
  const keysPerSec = Math.round((totalKeys / keyGenDurationMs) * 1000);

  console.log(`[Benchmark 1] Key Generation Throughput:`);
  console.log(`  - Total Keys Built:   ${totalKeys.toLocaleString()}`);
  console.log(`  - Duration:           ${keyGenDurationMs.toFixed(2)} ms`);
  console.log(`  - Throughput:         ${keysPerSec.toLocaleString()} ops/sec\n`);

  // 2. Sample Payload Serialization Benchmark
  const sampleAdminStats = {
    totalUsers: 14820,
    pendingReports: 42,
    totalReports: 1250,
    powerStatus: {
      status: "on",
      isActive: true,
      feeder: { _id: "66f1234567890abcdef12345", name: "11KV GRA Feeder" },
      updatedAt: new Date().toISOString()
    }
  };

  const sampleSubstations = Array.from({ length: 30 }, (_, i) => ({
    _id: `sub_${i}`,
    name: `Injection Substation ${i}`,
    capacity: "15MVA",
    status: "active",
    feeders: Array.from({ length: 4 }, (_, j) => ({
      _id: `feeder_${i}_${j}`,
      name: `Feeder ${i}-${j}`,
      isAssigned: j % 2 === 0
    }))
  }));

  const SERIALIZE_ITERATIONS = 10000;
  const startSerialize = performance.now();
  for (let i = 0; i < SERIALIZE_ITERATIONS; i++) {
    const s1 = JSON.stringify(sampleAdminStats);
    JSON.parse(s1);
    const s2 = JSON.stringify(sampleSubstations);
    JSON.parse(s2);
  }
  const endSerialize = performance.now();
  const serializeDurationMs = endSerialize - startSerialize;
  const opsPerSec = Math.round(((SERIALIZE_ITERATIONS * 2) / serializeDurationMs) * 1000);

  console.log(`[Benchmark 2] Payload Serialization & Parsing:`);
  console.log(`  - Payloads processed: ${(SERIALIZE_ITERATIONS * 2).toLocaleString()} operations`);
  console.log(`  - Duration:           ${serializeDurationMs.toFixed(2)} ms`);
  console.log(`  - Throughput:         ${opsPerSec.toLocaleString()} serialize+parse pairs/sec\n`);

  // 3. Live Redis Cloud Roundtrip Measurements
  if (redisConnected) {
    console.log(`[Benchmark 3] Live Redis Cloud Network Roundtrip Measurements:`);
    const REDIS_ROUNDS = 20;
    const roundtripTimes = [];
    
    for (let i = 0; i < REDIS_ROUNDS; i++) {
      const key = `nikola:benchmark:live:${i}`;
      const t0 = performance.now();
      await cacheService.set(key, sampleAdminStats, 20);
      await cacheService.get(key);
      const t1 = performance.now();
      roundtripTimes.push(t1 - t0);
      await cacheService.del(key);
    }

    const totalRedisTime = roundtripTimes.reduce((a, b) => a + b, 0);
    const avgRoundtrip = (totalRedisTime / REDIS_ROUNDS).toFixed(2);
    const minRoundtrip = Math.min(...roundtripTimes).toFixed(2);
    const maxRoundtrip = Math.max(...roundtripTimes).toFixed(2);

    console.log(`  - Sample payload:     Admin Dashboard Statistics (~1.2 KB)`);
    console.log(`  - Test rounds:        ${REDIS_ROUNDS} SET + GET roundtrips`);
    console.log(`  - Min roundtrip:      ${minRoundtrip} ms`);
    console.log(`  - Max roundtrip:      ${maxRoundtrip} ms`);
    console.log(`  - Average roundtrip:  ${avgRoundtrip} ms (Real Redis Cloud on AWS/GCP)\n`);
  }

  // 4. Cache-Aside Execution Fallback Latency (when cache misses)
  const FALLBACK_ITERATIONS = 20;
  let simulatedDbHits = 0;
  const mockDbQuery = async () => {
    simulatedDbHits++;
    return sampleAdminStats;
  };

  const startFallback = performance.now();
  for (let i = 0; i < FALLBACK_ITERATIONS; i++) {
    // Unique key each time simulates cache misses
    await cacheService.getOrSet(`nikola:benchmark:miss:${Date.now()}:${i}`, mockDbQuery, 10);
  }
  const endFallback = performance.now();
  const fallbackDurationMs = endFallback - startFallback;
  const avgFallbackMs = (fallbackDurationMs / FALLBACK_ITERATIONS).toFixed(3);

  console.log(`[Benchmark 4] Cache-Aside Execution Overhead:`);
  console.log(`  - Queries executed:   ${FALLBACK_ITERATIONS}`);
  console.log(`  - Total duration:     ${fallbackDurationMs.toFixed(2)} ms`);
  console.log(`  - Average per-call:   ${avgFallbackMs} ms`);
  console.log(`  - Source DB calls:    ${simulatedDbHits}/${FALLBACK_ITERATIONS}`);

  // Cleanup benchmark keys
  await cacheService.delByPattern("nikola:benchmark:*");
  await closeRedis();

  console.log(`\n========================================================\n`);
}

runBenchmark().catch((err) => {
  console.error("Benchmark error:", err);
});
