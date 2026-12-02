import fs from "fs";
import path from "path";
import dotenv from "dotenv";
import { fileURLToPath } from "url";
import { initRedis, isRedisConnected, closeRedis, sanitizeRedisUrl, resolveRedisUrl, extractRedisUrl } from "../config/redis.js";
import cacheService from "../services/cacheService.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function runVerification() {
  console.log("\n========================================================");
  console.log("   NIKOLA REDIS ENVIRONMENT & ISOLATION VERIFICATION");
  console.log("========================================================\n");

  let allPassed = true;
  const results = [];

  function record(title, passed, detail) {
    results.push({ title, passed, detail });
    if (!passed) allPassed = false;
    console.log(`${passed ? "✅ [PASS]" : "❌ [FAIL]"} ${title}`);
    if (detail) console.log(`   ${detail}`);
  }

  // 1. Root .env does not contain REDIS_URL
  const rootEnvPath = path.resolve(__dirname, "../../.env");
  const rootContent = fs.readFileSync(rootEnvPath, "utf8");
  const rootParsed = dotenv.parse(rootContent);
  const rootHasRedis = "REDIS_URL" in rootParsed;
  record(
    "1. Root .env does NOT contain REDIS_URL",
    !rootHasRedis,
    rootHasRedis ? "Found REDIS_URL in root .env" : "Root .env has no REDIS_URL (backend/.env is single source)"
  );

  // 2. backend/.env contains a valid REDIS_URL
  const backendEnvPath = path.resolve(__dirname, "../.env");
  const backendContent = fs.readFileSync(backendEnvPath, "utf8");
  const backendParsed = dotenv.parse(backendContent);
  const backendHasRedis = Boolean(backendParsed.REDIS_URL && backendParsed.REDIS_URL.trim() !== "");
  const extracted = extractRedisUrl(backendParsed.REDIS_URL);
  record(
    "2. backend/.env contains valid REDIS_URL",
    backendHasRedis && Boolean(extracted),
    extracted ? `Scheme: ${extracted.startsWith("rediss://") ? "rediss (TLS)" : "redis (standard)"}` : "Invalid format"
  );

  // 3. resolveRedisUrl resolves from backend/.env
  const resolved = resolveRedisUrl();
  record(
    "3. resolveRedisUrl() resolves cleanly",
    Boolean(resolved) && resolved === extracted,
    "Matches backend/.env exact sanitized target"
  );

  // 4. sanitizeRedisUrl redacts passwords
  const sanitized = sanitizeRedisUrl(resolved);
  const hasSecret = backendParsed.REDIS_URL && backendParsed.REDIS_URL.includes(":") && sanitized.includes(backendParsed.REDIS_URL.split(":")[2]?.split("@")[0]);
  record(
    "4. sanitizeRedisUrl() redacts credentials",
    sanitized.includes("***") && !hasSecret,
    `Sanitized: ${sanitized}`
  );

  // 5. Connect to live Redis Cloud and send PING
  console.log("\n--- Live Redis Cloud Connection Test ---");
  const client = await initRedis();
  const connected = isRedisConnected();
  record(
    "5. Live Redis Cloud connection established",
    connected,
    connected ? "Client is READY" : "Connection failed"
  );

  if (client && connected) {
    const pong = await client.ping();
    record(
      "6. Redis PING returned PONG",
      pong === "PONG",
      `Received response: "${pong}"`
    );

    // 7. Atomic SET, GET, DEL
    const testKey = `nikola:test:env_audit_${Date.now()}`;
    const testVal = { source: "backend/.env", timestamp: Date.now() };
    await client.set(testKey, JSON.stringify(testVal), "EX", 15);
    const retrievedRaw = await client.get(testKey);
    const retrieved = JSON.parse(retrievedRaw || "{}");
    const getSuccess = retrieved.source === testVal.source;
    await client.del(testKey);
    const afterDel = await client.get(testKey);

    record(
      "7. Real SET, GET, and DEL lifecycle succeeds",
      getSuccess && afterDel === null,
      "Key written, verified exact match, and evicted"
    );

    // 8. CacheService integration test
    const cacheKey = `nikola:audit_tenant:admin-stats:test`;
    let fetchCount = 0;
    const fetcher = async () => {
      fetchCount++;
      return { stats: "live_test", counter: fetchCount };
    };

    // First request: Miss
    const r1 = await cacheService.getOrSet(cacheKey, fetcher, 30);
    // Second request: Hit
    const r2 = await cacheService.getOrSet(cacheKey, fetcher, 30);
    // Evict
    await cacheService.delByPattern("nikola:audit_tenant:*");
    // Third request: Miss
    const r3 = await cacheService.getOrSet(cacheKey, fetcher, 30);
    await cacheService.delByPattern("nikola:audit_tenant:*");

    const cachingValid = r1.counter === 1 && r2.counter === 1 && fetchCount === 2 && r3.counter === 2;
    record(
      "8. CacheService multi-tenant flow (MISS -> HIT -> Invalidation -> MISS)",
      cachingValid,
      `Fetch calls: ${fetchCount} (Expected 2)`
    );

    await closeRedis();
  } else {
    record("6. Redis PING returned PONG", false, "Redis offline");
    record("7. Real SET, GET, and DEL lifecycle succeeds", false, "Redis offline");
    record("8. CacheService flow", false, "Redis offline");
  }

  console.log("\n========================================================");
  console.log(`Verification completed: ${results.filter(r => r.passed).length}/${results.length} passed.`);
  console.log("========================================================\n");

  if (!allPassed) {
    process.exit(1);
  }
}

runVerification().catch((err) => {
  console.error("Verification error:", err);
  process.exit(1);
});
