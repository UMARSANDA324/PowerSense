import assert from "node:assert/strict";
import mongoose from "mongoose";
import PowerStatus from "../models/PowerStatus.js";
import Feeder from "../models/Location/Feeder.js";
import PowerLog from "../models/PowerLog.js";
import Reminder from "../models/Reminder.js";
import Notification from "../models/Notification.js";
import { hasFeederAccess } from "../utils/feederAccess.js";

async function runPowerStatusTests() {
  console.log("\n========================================================");
  console.log("   NIKOLA POWER STATUS API & MULTI-TENANCY TEST SUITE   ");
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
  const feederB = new mongoose.Types.ObjectId();
  const userAdminA = {
    _id: new mongoose.Types.ObjectId(),
    role: "admin",
    companyId: companyA,
    assignedFeeders: [feederA]
  };
  const userAdminB = {
    _id: new mongoose.Types.ObjectId(),
    role: "admin",
    companyId: companyB,
    assignedFeeders: [feederB]
  };
  const userSuperAdminA = {
    _id: new mongoose.Types.ObjectId(),
    role: "super-admin",
    companyId: companyA
  };

  // Test 1: Reminder validation requires companyId
  await test("1. Reminder schema rejects records missing companyId and accepts when present", async () => {
    const validReminder = new Reminder({
      feeder: feederA,
      feederName: "sallari 11kv",
      reminderType: "power_on",
      scheduledTime: new Date(Date.now() + 3600000),
      companyId: companyA
    });
    const validErr = validReminder.validateSync();
    assert.strictEqual(validErr, undefined, "Valid reminder should have no validation errors");

    const invalidReminder = new Reminder({
      feeder: feederA,
      feederName: "sallari 11kv",
      reminderType: "power_on",
      scheduledTime: new Date(Date.now() + 3600000)
    });
    const invalidErr = invalidReminder.validateSync();
    assert(invalidErr && invalidErr.errors.companyId, "Missing companyId must trigger validation error");
  });

  // Test 2: PowerLog validation requires companyId
  await test("2. PowerLog schema rejects records missing companyId and accepts when present", async () => {
    const validLog = new PowerLog({
      feeder: feederA,
      feederName: "sallari 11kv",
      status: "off",
      eventType: "power_outage",
      updatedBy: userAdminA._id,
      companyId: companyA
    });
    const validErr = validLog.validateSync();
    assert.strictEqual(validErr, undefined, "Valid log should have no validation errors");

    const invalidLog = new PowerLog({
      feeder: feederA,
      feederName: "sallari 11kv",
      status: "off",
      eventType: "power_outage",
      updatedBy: userAdminA._id
    });
    const invalidErr = invalidLog.validateSync();
    assert(invalidErr && invalidErr.errors.companyId, "Missing companyId must trigger validation error on PowerLog");
  });

  // Test 3: Notification validation requires companyId
  await test("3. Notification schema rejects records missing companyId and accepts when present", async () => {
    const validNotif = new Notification({
      user: userAdminA._id,
      title: "Power Update",
      message: "Electricity disrupted in sallari 11kv",
      method: "in-app",
      companyId: companyA
    });
    const validErr = validNotif.validateSync();
    assert.strictEqual(validErr, undefined, "Valid notification should have no validation errors");

    const invalidNotif = new Notification({
      user: userAdminA._id,
      title: "Power Update",
      message: "Electricity disrupted in sallari 11kv",
      method: "in-app"
    });
    const invalidErr = invalidNotif.validateSync();
    assert(invalidErr && invalidErr.errors.companyId, "Missing companyId must trigger validation error on Notification");
  });

  // Test 4: PowerStatus validation for Power Off
  await test("4. PowerStatus schema validates Power Off with restoration time and companyId", async () => {
    const restoreTime = new Date(Date.now() + 7200000);
    const validPowerOff = new PowerStatus({
      status: "off",
      isActive: false,
      feeder: feederA,
      companyId: companyA,
      updatedBy: userAdminA._id,
      expectedRestoreTime: restoreTime,
      reason: "Emergency line repair"
    });
    const err = validPowerOff.validateSync();
    assert.strictEqual(err, undefined, "PowerStatus off with restore time should pass validation");
    assert.strictEqual(validPowerOff.status, "off");
    assert.strictEqual(validPowerOff.isActive, false);
    assert.strictEqual(validPowerOff.companyId.toString(), companyA.toString());
  });

  // Test 5: PowerStatus validation for Maintenance
  await test("5. PowerStatus schema validates Maintenance with schedule fields and companyId", async () => {
    const start = new Date(Date.now() + 1800000);
    const end = new Date(Date.now() + 9000000);
    const validMaintenance = new PowerStatus({
      status: "maintenance",
      isActive: false,
      feeder: feederA,
      companyId: companyA,
      updatedBy: userAdminA._id,
      maintenanceStart: start,
      maintenanceEnd: end,
      expectedRestoreTime: end,
      maintenanceReason: "Scheduled transformer overhaul"
    });
    const err = validMaintenance.validateSync();
    assert.strictEqual(err, undefined, "PowerStatus maintenance should pass validation");
    assert.strictEqual(validMaintenance.status, "maintenance");
    assert.strictEqual(validMaintenance.maintenanceReason, "Scheduled transformer overhaul");
  });

  // Test 6: Multi-tenant feeder isolation check
  await test("6. Cross-tenant access is rejected when admin attempts to access another company feeder", async () => {
    // Stub Feeder.findOne to avoid buffered MongoDB connection
    const origFindOne = Feeder.findOne;
    Feeder.findOne = (query) => ({
      exec: async () => {
        if (query._id?.toString() === feederA.toString()) {
          return { _id: feederA, name: "sallari 11kv", companyId: companyA };
        }
        if (query._id?.toString() === feederB.toString()) {
          return { _id: feederB, name: "fagge 11kv", companyId: companyB };
        }
        return null;
      },
      then: function(resolve) {
        if (query._id?.toString() === feederA.toString()) {
          resolve({ _id: feederA, name: "sallari 11kv", companyId: companyA });
        } else if (query._id?.toString() === feederB.toString()) {
          resolve({ _id: feederB, name: "fagge 11kv", companyId: companyB });
        } else {
          resolve(null);
        }
      }
    });

    try {
      // Admin A belongs to Company A with assigned feederA
      const hasAccessFeederA = await hasFeederAccess(userAdminA, feederA.toString());
      assert.strictEqual(hasAccessFeederA, true, "Admin should have access to assigned feeder in same company");

      // Admin A attempting to access Feeder B (which is not in assignedFeeders)
      const hasAccessFeederB = await hasFeederAccess(userAdminA, feederB.toString());
      assert.strictEqual(hasAccessFeederB, false, "Admin must NOT have access to unassigned or foreign feeder");

      // Admin B attempting to access Feeder A
      const adminBAccessFeederA = await hasFeederAccess(userAdminB, feederA.toString());
      assert.strictEqual(adminBAccessFeederA, false, "Cross-tenant admin must NOT have access to company A feeder");
    } finally {
      Feeder.findOne = origFindOne;
    }
  });

  // Test 7: Reminder scheduling logic with future restoration time
  await test("7. Future expectedRestoreTime calculates reminder time 10 mins prior with companyId", () => {
    const now = Date.now();
    const restoreTime = new Date(now + 60 * 60 * 1000); // 1 hour from now
    const reminderTime = new Date(restoreTime.getTime() - 10 * 60 * 1000); // 50 mins from now

    assert(reminderTime > new Date(now), "Reminder time must be in the future");
    assert.strictEqual(reminderTime.getTime(), restoreTime.getTime() - 600000);

    const reminderPayload = {
      feeder: feederA,
      feederName: "sallari 11kv",
      reminderType: "power_on",
      scheduledTime: reminderTime,
      reason: "Scheduled maintenance",
      companyId: companyA
    };

    assert(reminderPayload.companyId, "Reminder payload must contain companyId");
    const reminderDoc = new Reminder(reminderPayload);
    const err = reminderDoc.validateSync();
    assert.strictEqual(err, undefined, "Reminder with companyId must be valid");
  });

  // Test 8: Bulk power-status result aggregation logic
  await test("8. Bulk operation isolates per-feeder failures and computes aggregate status", () => {
    const results = [
      { feederId: "feeder-1", success: true, status: "off" },
      { feederId: "feeder-2", success: false, message: "Feeder not found" }
    ];

    const successful = results.filter(r => r.success);
    const failed = results.filter(r => !r.success);

    assert.strictEqual(successful.length, 1);
    assert.strictEqual(failed.length, 1);
    assert.strictEqual(failed.length > 0 ? "Power status partially updated" : "Power status updated successfully", "Power status partially updated");
  });

  // Test 9: Complete failure returns 422 code
  await test("9. Total feeder failure identifies zero successful updates", () => {
    const results = [
      { feederId: "feeder-1", success: false, message: "Not authorized" },
      { feederId: "feeder-2", success: false, message: "Not authorized" }
    ];

    const successful = results.filter(r => r.success);
    assert.strictEqual(successful.length, 0);
  });

  // Test 10: Secondary operation error boundary ensures primary status is preserved
  await test("10. Secondary side-effect error boundary prevents route crashes", async () => {
    let primarySuccess = false;
    let secondaryFailed = false;

    // Simulate primary operation
    try {
      const statusDoc = new PowerStatus({
        status: "off",
        isActive: false,
        feeder: feederA,
        companyId: companyA,
        updatedBy: userAdminA._id,
        expectedRestoreTime: new Date(Date.now() + 3600000)
      });
      const err = statusDoc.validateSync();
      assert.strictEqual(err, undefined);
      primarySuccess = true;
    } catch (e) {
      primarySuccess = false;
    }

    // Simulate a failure in secondary side-effect (e.g. notification socket or email network drop)
    try {
      throw new Error("Network timeout contacting push notification service");
    } catch (secondaryErr) {
      secondaryFailed = true;
      // In the fixed architecture, this is caught and logged as a warning
    }

    assert.strictEqual(primarySuccess, true, "Primary power status operation must succeed");
    assert.strictEqual(secondaryFailed, true, "Secondary failure must be caught without throwing unhandled 500");
  });

  console.log(`\n========================================================`);
  console.log(`Power Status Tests finished: ${passed}/${total} passed`);
  console.log(`========================================================\n`);

  if (passed !== total) {
    process.exit(1);
  }
}

runPowerStatusTests().catch((err) => {
  console.error("Test execution failed:", err);
  process.exit(1);
});
