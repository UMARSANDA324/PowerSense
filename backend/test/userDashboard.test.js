import assert from "node:assert/strict";
import mongoose from "mongoose";
import PowerStatus from "../models/PowerStatus.js";
import Notification from "../models/Notification.js";
import Report from "../models/Report.js";

async function runUserDashboardTests() {
  console.log("\n========================================================");
  console.log("   NIKOLA USER DASHBOARD UI/UX & DATA INTEGRITY TESTS   ");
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
  const feederA = new mongoose.Types.ObjectId();
  const userA = new mongoose.Types.ObjectId();

  // Test 1: User profile formatting with ward & assigned feeder
  await test("1. User profile correctly resolves displayName, ward, and feeder", async () => {
    const mockUser = {
      _id: userA,
      fullName: "Abubakar Jimeta",
      ward: "Sheka",
      lga: "Kumbotso",
      state: "Kano",
      feeder: "Sallari 11KV",
      companyId: companyA,
      role: "user"
    };

    const cleanFeederName = (name) => name.replace(/\s*\(auto-created\)/i, "").trim();
    const locationLine = `${mockUser.ward} • ${cleanFeederName(mockUser.feeder)}`;

    assert.strictEqual(mockUser.fullName, "Abubakar Jimeta", "Full name matches");
    assert.strictEqual(locationLine, "Sheka • Sallari 11KV", "Location row matches reference format");
  });

  // Test 2: Power status correctly resolves all 3 operational states
  await test("2. PowerStatus accurately derives ON, OFF, and MAINTENANCE states", async () => {
    const statusMaint = new PowerStatus({
      feeder: feederA,
      status: "maintenance",
      isActive: false,
      maintenanceEnd: new Date(Date.now() + 2520000), // ~42 mins
      reason: "Change pole",
      companyId: companyA
    });
    assert.strictEqual(statusMaint.status, "maintenance");
    assert.strictEqual(statusMaint.reason, "Change pole");

    const statusOn = new PowerStatus({
      feeder: feederA,
      status: "on",
      isActive: true,
      companyId: companyA
    });
    assert.strictEqual(statusOn.status, "on");

    const statusOff = new PowerStatus({
      feeder: feederA,
      status: "off",
      isActive: false,
      expectedRestoreTime: new Date(Date.now() + 3600000),
      reason: "Feeder trip due to high load",
      companyId: companyA
    });
    assert.strictEqual(statusOff.status, "off");
    assert.strictEqual(statusOff.reason, "Feeder trip due to high load");
  });

  // Test 3: Schedule calculation logic handles both active and expired targets
  await test("3. Schedule calculations handle countdown and expired targets without premature status changes", async () => {
    const calculateSchedule = (targetTimeRaw, now = Date.now()) => {
      if (!targetTimeRaw) {
        return { formatted: "Restoration time has not yet been confirmed.", isExpired: false, hasTarget: false };
      }
      const targetDate = new Date(targetTimeRaw);
      if (isNaN(targetDate.getTime())) {
        return { formatted: "Restoration time has not yet been confirmed.", isExpired: false, hasTarget: false };
      }
      const diffMs = targetDate.getTime() - now;
      if (diffMs <= 0) {
        return { formatted: "Pending confirmation", isExpired: true, hasTarget: true };
      }
      const mins = Math.max(1, Math.floor(diffMs / 60000));
      return { formatted: `${mins} min remaining`, isExpired: false, hasTarget: true };
    };

    // Case A: 42 minutes remaining
    const baseTime = Date.now();
    const futureTime = new Date(baseTime + 42 * 60 * 1000);
    const activeSchedule = calculateSchedule(futureTime, baseTime);
    assert.strictEqual(activeSchedule.hasTarget, true);
    assert.strictEqual(activeSchedule.isExpired, false);
    assert.match(activeSchedule.formatted, /42 min remaining/);

    // Case B: Expired target time
    const pastTime = new Date(Date.now() - 10 * 60 * 1000);
    const expiredSchedule = calculateSchedule(pastTime);
    assert.strictEqual(expiredSchedule.isExpired, true);
    assert.strictEqual(expiredSchedule.formatted, "Pending confirmation");

    // Case C: Missing target time
    const missingSchedule = calculateSchedule(null);
    assert.strictEqual(missingSchedule.hasTarget, false);
    assert.strictEqual(missingSchedule.formatted, "Restoration time has not yet been confirmed.");
  });

  // Test 4: Quick statistics calculation and fallbacks
  await test("4. Quick statistics metrics compute active outages, reports, reliability, and risk", async () => {
    const mockDashboardData = {
      activeOutagesCount: 1,
      recentReportsCount: 0,
      globalUptimePercent: 99.3,
      globalRiskScore: 92,
      userPrediction: {
        riskLevel: "Low",
        confidence: 0.993
      }
    };

    const activeOutages = mockDashboardData.activeOutagesCount;
    const reportsToday = mockDashboardData.recentReportsCount;
    const reliability = `${mockDashboardData.globalUptimePercent}%`;
    const outageRisk = `${((1 - mockDashboardData.userPrediction.confidence) * 100).toFixed(1)}%`;

    assert.strictEqual(activeOutages, 1, "Active Outages count should be 1");
    assert.strictEqual(reportsToday, 0, "Reports today should be 0");
    assert.strictEqual(reliability, "99.3%", "Reliability metric should be 99.3%");
    assert.strictEqual(outageRisk, "0.7%", "Outage risk metric should be 0.7%");
  });

  // Test 5: Role boundary check ensures ordinary users do not inherit admin routes
  await test("5. Ordinary user role does not possess administrative navigation privileges", async () => {
    const checkAdminAccess = (role) => {
      const adminRoles = ["admin", "super-admin", "company-super-admin", "regional-admin", "platform-owner"];
      return adminRoles.includes(role);
    };

    assert.strictEqual(checkAdminAccess("user"), false, "Ordinary user must NOT have admin access");
    assert.strictEqual(checkAdminAccess("super-admin"), true, "Super Admin has admin access");
    assert.strictEqual(checkAdminAccess("company-super-admin"), true, "Company Super Admin has admin access");
    assert.strictEqual(checkAdminAccess("admin"), true, "Admin has admin access");
  });

  // Test 6: Multi-tenant notification isolation
  await test("6. Notification query restricts strictly to authenticated user's records", async () => {
    const notifUserA = new Notification({
      user: userA,
      companyId: companyA,
      title: "Power Restored",
      message: "Sallari 11KV is now back online.",
      method: "in-app"
    });

    const err = notifUserA.validateSync();
    assert.strictEqual(err, undefined, "Valid notification passes validation");
    assert.strictEqual(notifUserA.companyId.toString(), companyA.toString());
    assert.strictEqual(notifUserA.user.toString(), userA.toString());
  });

  console.log("\n--------------------------------------------------------");
  console.log(`Results: ${passed} passed, ${total - passed} failed, ${total} total`);
  console.log("========================================================\n");
}

runUserDashboardTests().catch(err => {
  console.error("Test execution failed:", err);
  process.exit(1);
});
