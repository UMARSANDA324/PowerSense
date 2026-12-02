import assert from "node:assert/strict";
import { QueryClient } from "@tanstack/react-query";
import { queryClient } from "../src/queryClient.js";
import { queryKeys } from "../src/constants/queryKeys.js";

async function runFrontendTests() {
  console.log("\n========================================================");
  console.log("   NIKOLA FRONTEND TANSTACK QUERY & TENANCY TEST SUITE");
  console.log("========================================================\n");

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

  // 1. QueryClient is configured with appropriate defaults
  await test("1. QueryClient has production-ready defaults configured", () => {
    assert(queryClient instanceof QueryClient);
    const defaults = queryClient.getDefaultOptions().queries;
    assert.strictEqual(defaults.staleTime, 30000, "staleTime should be 30s");
    assert.strictEqual(defaults.gcTime, 300000, "gcTime should be 5 minutes");
    assert.strictEqual(defaults.retry, 1, "retry should be 1");
    assert.strictEqual(defaults.refetchOnWindowFocus, false, "refetchOnWindowFocus disabled");
    assert.strictEqual(defaults.refetchOnReconnect, true, "refetchOnReconnect enabled");
  });

  // 2. Concurrent identical queries are deduplicated
  await test("2. Identical concurrent queries are deduplicated", async () => {
    const testClient = new QueryClient();
    let networkCallCount = 0;

    const mockFetcher = async () => {
      networkCallCount++;
      await new Promise((r) => setTimeout(r, 20));
      return { status: "active", version: 1 };
    };

    const key = queryKeys.adminStats("comp-123", "admin", "feeder-1");

    // Launch two concurrent fetch queries with the same key
    const [p1, p2] = await Promise.all([
      testClient.fetchQuery({ queryKey: key, queryFn: mockFetcher }),
      testClient.fetchQuery({ queryKey: key, queryFn: mockFetcher }),
    ]);

    assert.deepStrictEqual(p1, p2);
    assert.strictEqual(networkCallCount, 1, "Expected single deduplicated network call");
  });

  // 3. Query keys include tenant identifiers and roles
  await test("3. Query keys enforce multi-tenant isolation across companies and roles", () => {
    const companyA = "company_alpha";
    const companyB = "company_beta";

    const keyA = queryKeys.adminStats(companyA, "admin", "feederA");
    const keyB = queryKeys.adminStats(companyB, "admin", "feederA");

    assert.notDeepStrictEqual(keyA, keyB);
    assert(keyA.includes(companyA));
    assert(keyB.includes(companyB));
    assert(!keyA.includes(companyB));

    // Role dimension isolation
    const adminKey = queryKeys.injectionSubstations(companyA, "admin", "f1,f2");
    const superAdminKey = queryKeys.injectionSubstations(companyA, "super-admin", "all");
    assert.notDeepStrictEqual(adminKey, superAdminKey);
  });

  // 4. Stale data follows configured freshness rules
  await test("4. Stale data obeys configured freshness (stale vs fresh)", async () => {
    const testClient = new QueryClient();
    let fetchCount = 0;
    const fetcher = async () => {
      fetchCount++;
      return { timestamp: Date.now() };
    };

    const key = ["freshnessTest", "1"];

    // First fetch
    await testClient.fetchQuery({ queryKey: key, queryFn: fetcher, staleTime: 1000 });
    assert.strictEqual(fetchCount, 1);

    // Immediate second fetch while still fresh -> should NOT call fetcher again
    const cachedData = await testClient.fetchQuery({ queryKey: key, queryFn: fetcher, staleTime: 1000 });
    assert.strictEqual(fetchCount, 1);
    assert(cachedData.timestamp > 0);
  });

  // 5. Successful mutations invalidate relevant queries
  await test("5. Invalidation marks queries as invalid/stale", async () => {
    const testClient = new QueryClient();
    const key = queryKeys.predictions("company_1");
    await testClient.setQueryData(key, [{ id: 1, feeder: "feeder-1" }]);

    const beforeState = testClient.getQueryState(key);
    assert.strictEqual(beforeState.isInvalidated, false);

    // Invalidate
    await testClient.invalidateQueries({ queryKey: ["predictions"] });

    const afterState = testClient.getQueryState(key);
    assert.strictEqual(afterState.isInvalidated, true);
  });

  // 6. Logout clears authenticated cached data
  await test("6. queryClient.clear() completely purges all server caches on logout", async () => {
    const testClient = new QueryClient();
    testClient.setQueryData(queryKeys.adminStats("comp-secret", "super-admin"), { secret: "confidential" });
    testClient.setQueryData(queryKeys.unreadCount("user-123", "comp-secret"), 5);

    assert(testClient.getQueryData(queryKeys.adminStats("comp-secret", "super-admin")) !== undefined);
    assert(testClient.getQueryData(queryKeys.unreadCount("user-123", "comp-secret")) !== undefined);

    // Simulate logout action
    testClient.clear();

    assert.strictEqual(testClient.getQueryData(queryKeys.adminStats("comp-secret", "super-admin")), undefined);
    assert.strictEqual(testClient.getQueryData(queryKeys.unreadCount("user-123", "comp-secret")), undefined);
    assert.strictEqual(testClient.getQueryCache().getAll().length, 0);
  });

  // 7. Account / company switching does not expose previous cached results
  await test("7. Tenant switching uses isolated query keys avoiding cross-tenant leakage", () => {
    const testClient = new QueryClient();
    const company1Key = queryKeys.powerStatus("comp_1", "feeder_alpha");
    const company2Key = queryKeys.powerStatus("comp_2", "feeder_alpha");

    testClient.setQueryData(company1Key, { status: "on", company: "Company 1" });

    // When tenant 2 opens the same feeder
    const tenant2Data = testClient.getQueryData(company2Key);
    assert.strictEqual(tenant2Data, undefined, "Tenant 2 must receive no cached data from Tenant 1");
  });

  // 8. Query state maintains loading and error tracking
  await test("8. Query handles error and loading states accurately", async () => {
    const testClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    const failingKey = ["failingQuery"];
    let errorCaught = false;

    try {
      await testClient.fetchQuery({
        queryKey: failingKey,
        queryFn: async () => {
          throw new Error("Simulated network timeout");
        },
      });
    } catch {
      errorCaught = true;
    }

    assert(errorCaught, "Error should propagate from failed fetch");
    const state = testClient.getQueryState(failingKey);
    assert.strictEqual(state.status, "error");
    assert.strictEqual(state.error?.message, "Simulated network timeout");
  });

  // 9. Prediction query key incorporates feeder and riskLevel dimensions
  await test("9. Prediction query keys isolate across feeder and riskLevel dimensions", () => {
    const company = "comp_predict_test";
    const keyAll = queryKeys.predictions(company);
    const keyFeeder = queryKeys.predictions(company, "Feeder-11KV", "critical");

    assert.notDeepStrictEqual(keyAll, keyFeeder);
    assert.deepStrictEqual(keyFeeder, ["predictions", company, "Feeder-11KV", "critical"]);
  });

  // 10. Socket powerStatusUpdated event invalidation synchronization
  await test("10. Socket powerStatusUpdated invalidates power, allPowerStatus, and adminStats caches", async () => {
    const testClient = new QueryClient();
    const powerKey = queryKeys.powerStatus("c1", "feederA");
    const allPowerKey = queryKeys.allPowerStatus("c1", "admin", "feederA");
    const adminStatsKey = queryKeys.adminStats("c1", "admin", "feederA");

    testClient.setQueryData(powerKey, { status: "on" });
    testClient.setQueryData(allPowerKey, [{ feeder: "feederA", status: "on" }]);
    testClient.setQueryData(adminStatsKey, { totalUsers: 10 });

    assert.strictEqual(testClient.getQueryState(powerKey).isInvalidated, false);
    assert.strictEqual(testClient.getQueryState(allPowerKey).isInvalidated, false);
    assert.strictEqual(testClient.getQueryState(adminStatsKey).isInvalidated, false);

    // Simulate socket powerStatusUpdated handler actions
    await Promise.all([
      testClient.invalidateQueries({ queryKey: ["powerStatus"] }),
      testClient.invalidateQueries({ queryKey: ["allPowerStatus"] }),
      testClient.invalidateQueries({ queryKey: ["adminStats"] }),
    ]);

    assert.strictEqual(testClient.getQueryState(powerKey).isInvalidated, true);
    assert.strictEqual(testClient.getQueryState(allPowerKey).isInvalidated, true);
    assert.strictEqual(testClient.getQueryState(adminStatsKey).isInvalidated, true);
  });

  // 11. Socket unread count invalidation synchronization
  await test("11. Real-time message creation event invalidates unreadCount query", async () => {
    const testClient = new QueryClient();
    const unreadKey = queryKeys.unreadCount("user1", "company1");
    testClient.setQueryData(unreadKey, 2);

    assert.strictEqual(testClient.getQueryState(unreadKey).isInvalidated, false);

    // Simulate socket company.message.created handler
    await testClient.invalidateQueries({ queryKey: ["unreadCount"] });

    assert.strictEqual(testClient.getQueryState(unreadKey).isInvalidated, true);
  });

  // 12. Injection substations query key with assigned feeders scope
  await test("12. Injection substations query keys correctly isolate per admin scopeKey", () => {
    const company = "company_100";
    const admin1Scope = "feed-1,feed-2";
    const admin2Scope = "feed-3";
    const superAdminScope = "all";

    const keyAdmin1 = queryKeys.injectionSubstations(company, "admin", admin1Scope);
    const keyAdmin2 = queryKeys.injectionSubstations(company, "admin", admin2Scope);
    const keySuperAdmin = queryKeys.injectionSubstations(company, "super-admin", superAdminScope);

    assert.notDeepStrictEqual(keyAdmin1, keyAdmin2);
    assert.notDeepStrictEqual(keyAdmin1, keySuperAdmin);
    assert.deepStrictEqual(keyAdmin1, ["injectionSubstations", company, "admin", admin1Scope]);
  });

  // 13. Admin feeders query key and tenant isolation for Power Control
  await test("13. Admin feeders query keys correctly isolate per company and admin scopeKey", async () => {
    const companyA = "company_AAA";
    const companyB = "company_BBB";
    const adminScope = "f1,f2";
    const superAdminScope = "all";

    const keyAdminA = queryKeys.adminFeeders(companyA, "admin", adminScope);
    const keyAdminB = queryKeys.adminFeeders(companyB, "admin", adminScope);
    const keySuperAdminA = queryKeys.adminFeeders(companyA, "super-admin", superAdminScope);

    assert.notDeepStrictEqual(keyAdminA, keyAdminB, "Different companies must have different keys");
    assert.notDeepStrictEqual(keyAdminA, keySuperAdminA, "Admin with assigned feeders must differ from super-admin");
    assert.deepStrictEqual(keyAdminA, ["adminFeeders", companyA, "admin", adminScope]);

    // Test invalidation via queryClient
    const testClient = new QueryClient();
    testClient.setQueryData(keyAdminA, [{ _id: "f1", name: "Feeder 1" }]);
    assert.strictEqual(testClient.getQueryState(keyAdminA).isInvalidated, false);

    await testClient.invalidateQueries({ queryKey: ["adminFeeders"] });
    assert.strictEqual(testClient.getQueryState(keyAdminA).isInvalidated, true);
  });

  console.log(`\n========================================================`);
  console.log(`Frontend tests finished: ${passed}/${total} passed`);
  console.log(`========================================================\n`);

  if (passed !== total) {
    process.exit(1);
  }
}

runFrontendTests().catch((err) => {
  console.error("Frontend test execution failed:", err);
  process.exit(1);
});
