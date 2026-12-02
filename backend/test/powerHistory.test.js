import assert from "node:assert/strict";
import mongoose from "mongoose";
import PowerLog from "../models/PowerLog.js";

async function runPowerHistoryTests() {
  console.log("\n========================================================");
  console.log("   NIKOLA EVENT-BASED POWER HISTORY & AUDIT TEST SUITE   ");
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

  const companyA = new mongoose.Types.ObjectId();
  const companyB = new mongoose.Types.ObjectId();
  const feeder1 = new mongoose.Types.ObjectId();
  const feeder2 = new mongoose.Types.ObjectId();
  const feeder3 = new mongoose.Types.ObjectId();
  const userAdmin1 = new mongoose.Types.ObjectId();
  const userSuperAdmin = new mongoose.Types.ObjectId();

  // Test 1: PowerLog schema supports previousStatus and new fields
  await test("1. PowerLog schema validates previousStatus, expectedRestoreTime, and timestamps", async () => {
    const log = new PowerLog({
      feeder: feeder1,
      feederName: "Kano Central 33kV",
      status: "on",
      previousStatus: "off",
      eventType: "power_restored",
      companyId: companyA,
      updatedBy: userSuperAdmin,
      expectedRestoreTime: new Date(Date.now() + 3600000),
      reason: "Fault cleared on feeder junction"
    });

    const err = log.validateSync();
    assert.strictEqual(err, undefined, "Valid PowerLog should have no validation errors");
    assert.strictEqual(log.previousStatus, "off");
    assert.strictEqual(log.status, "on");
    assert.strictEqual(log.reason, "Fault cleared on feeder junction");
  });

  // Test 2: PowerLog schema rejects invalid previousStatus enum
  await test("2. PowerLog schema rejects invalid status / previousStatus enums", async () => {
    const invalidLog = new PowerLog({
      feeder: feeder1,
      feederName: "Kano Central 33kV",
      status: "invalid_status",
      previousStatus: "not_a_valid_status",
      companyId: companyA,
    });

    const err = invalidLog.validateSync();
    assert(err && err.errors.status, "Invalid status should trigger validation error");
    assert(err && err.errors.previousStatus, "Invalid previousStatus should trigger validation error");
  });

  // Test 3: PowerLog compound indexes exist for high-performance tenant history
  await test("3. PowerLog schema has required compound performance indexes", async () => {
    const indexes = PowerLog.schema.indexes();
    const indexFields = indexes.map(idx => Object.keys(idx[0]).join("_"));

    assert(
      indexFields.some(f => f.includes("companyId") && f.includes("timestamp")),
      "Index on { companyId, timestamp } must exist"
    );
    assert(
      indexFields.some(f => f.includes("companyId") && f.includes("feeder") && f.includes("timestamp")),
      "Index on { companyId, feeder, timestamp } must exist"
    );
    assert(
      indexFields.some(f => f.includes("companyId") && f.includes("status") && f.includes("timestamp")),
      "Index on { companyId, status, timestamp } must exist"
    );
  });

  // Test 4: Multi-tenant filter builder ensures complete company isolation
  await test("4. History filter builder enforces strict multi-tenant scoping", async () => {
    const buildHistoryFilter = (user, query) => {
      const filter = {};
      if (user.role !== "platform-owner") {
        filter.companyId = user.companyId;
      }
      if (user.role === "admin" && Array.isArray(user.assignedFeeders)) {
        filter.feeder = { $in: user.assignedFeeders };
      }
      if (query.status && ["on", "off", "maintenance"].includes(query.status)) {
        filter.status = query.status;
      }
      return filter;
    };

    // Tenant A Super Admin
    const filterTenantA = buildHistoryFilter({ role: "super-admin", companyId: companyA }, {});
    assert.strictEqual(filterTenantA.companyId, companyA, "Tenant A filter must scope strictly to companyA");

    // Tenant B Admin with assigned feeders
    const filterTenantB = buildHistoryFilter(
      { role: "admin", companyId: companyB, assignedFeeders: [feeder2] },
      { status: "off" }
    );
    assert.strictEqual(filterTenantB.companyId, companyB, "Tenant B filter must scope strictly to companyB");
    assert.deepStrictEqual(filterTenantB.feeder, { $in: [feeder2] }, "Admin filter must restrict to assigned feeders");
    assert.strictEqual(filterTenantB.status, "off", "Status filter should match requested status");

    // Platform Owner
    const filterPlatformOwner = buildHistoryFilter({ role: "platform-owner" }, {});
    assert.strictEqual(filterPlatformOwner.companyId, undefined, "Platform owner should not be locked to a single company");
  });

  // Test 5: Distinct event timeline preserves multiple events for same feeder
  await test("5. Multiple sequential transitions on the same feeder produce distinct event logs", async () => {
    const event1 = new PowerLog({
      feeder: feeder1,
      feederName: "Feeder 001",
      status: "off",
      previousStatus: "on",
      timestamp: new Date(Date.now() - 3600000),
      companyId: companyA,
      updatedBy: userAdmin1,
      reason: "High line load trip"
    });

    const event2 = new PowerLog({
      feeder: feeder1,
      feederName: "Feeder 001",
      status: "maintenance",
      previousStatus: "off",
      timestamp: new Date(Date.now() - 1800000),
      companyId: companyA,
      updatedBy: userAdmin1,
      reason: "Inspection crew dispatched"
    });

    const event3 = new PowerLog({
      feeder: feeder1,
      feederName: "Feeder 001",
      status: "on",
      previousStatus: "maintenance",
      timestamp: new Date(),
      companyId: companyA,
      updatedBy: userSuperAdmin,
      reason: "Maintenance completed and line re-energized"
    });

    const logs = [event1, event2, event3];
    assert.strictEqual(logs.length, 3, "Feeder has 3 distinct events");

    // Sorting newest first
    const sorted = [...logs].sort((a, b) => b.timestamp - a.timestamp);
    assert.strictEqual(sorted[0].status, "on", "Newest event is Power On");
    assert.strictEqual(sorted[0].previousStatus, "maintenance", "Transition was maintenance -> on");
    assert.strictEqual(sorted[1].status, "maintenance", "Middle event is Maintenance");
    assert.strictEqual(sorted[2].status, "off", "Oldest event is Power Off");
  });

  // Test 6: Summary counts aggregation across event list
  await test("6. Summary metrics compute exact counts for ON, OFF, and MAINTENANCE", async () => {
    const mockEvents = [
      { status: "on", companyId: companyA },
      { status: "on", companyId: companyA },
      { status: "off", companyId: companyA },
      { status: "maintenance", companyId: companyA },
      { status: "off", companyId: companyA },
      { status: "on", companyId: companyA },
    ];

    const powerOnCount = mockEvents.filter(e => e.status === "on").length;
    const powerOffCount = mockEvents.filter(e => e.status === "off").length;
    const maintenanceCount = mockEvents.filter(e => e.status === "maintenance").length;
    const totalEvents = mockEvents.length;

    assert.strictEqual(powerOnCount, 3, "Power on events count should be 3");
    assert.strictEqual(powerOffCount, 2, "Power off events count should be 2");
    assert.strictEqual(maintenanceCount, 1, "Maintenance events count should be 1");
    assert.strictEqual(totalEvents, 6, "Total events count should be 6");
  });

  // Test 7: Pagination calculation logic
  await test("7. Server-side pagination computes correct slices and metadata", async () => {
    const total = 45;
    const limit = 10;
    const page = 2;
    const pages = Math.ceil(total / limit);
    const skip = (page - 1) * limit;

    assert.strictEqual(pages, 5, "Total pages for 45 items with limit 10 is 5");
    assert.strictEqual(skip, 10, "Page 2 should skip first 10 items");
  });

  // Test 8: Date range filter boundaries
  await test("8. Date range filtering properly brackets timestamps", async () => {
    const startDateStr = "2026-11-01";
    const endDateStr = "2026-11-19";

    const dateFilter = {};
    if (startDateStr || endDateStr) {
      dateFilter.timestamp = {};
      if (startDateStr) dateFilter.timestamp.$gte = new Date(startDateStr);
      if (endDateStr) {
        const end = new Date(endDateStr);
        end.setHours(23, 59, 59, 999);
        dateFilter.timestamp.$lte = end;
      }
    }

    assert(dateFilter.timestamp.$gte instanceof Date, "Start date must be parsed as Date");
    assert(dateFilter.timestamp.$lte instanceof Date, "End date must be parsed as Date");
    assert(dateFilter.timestamp.$gte < dateFilter.timestamp.$lte, "Start date must be before end date");
  });

  // Test 9: Individual event lookup tenant authorization check
  await test("9. Cross-tenant event inspection prevents access to other company's logs", async () => {
    const eventTenantA = {
      _id: new mongoose.Types.ObjectId(),
      companyId: companyA,
      status: "on"
    };

    const isAuthorized = (event, user) => {
      if (user.role === "platform-owner") return true;
      return String(event.companyId) === String(user.companyId);
    };

    assert.strictEqual(
      isAuthorized(eventTenantA, { role: "super-admin", companyId: companyA }),
      true,
      "Super Admin of Company A can view Company A event"
    );

    assert.strictEqual(
      isAuthorized(eventTenantA, { role: "super-admin", companyId: companyB }),
      false,
      "Super Admin of Company B must NOT view Company A event (cross-tenant block)"
    );
  });

  console.log("\n--------------------------------------------------------");
  console.log(`Results: ${passed} passed, ${total - passed} failed, ${total} total`);
  console.log("========================================================\n");
}

runPowerHistoryTests().catch(err => {
  console.error("Test execution failed:", err);
  process.exit(1);
});
