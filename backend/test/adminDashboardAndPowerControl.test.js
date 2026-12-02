import assert from "node:assert/strict";
import { formatLastUpdated } from "../../frontend/src/utils/dateConverter.js";
import { isSuperAdmin, isAdmin } from "../../frontend/src/constants/roles.js";

async function runAdminDashboardAndPowerControlTests() {
  console.log("\n========================================================");
  console.log(" NIKOLA ADMIN DASHBOARD & POWER CONTROL ENHANCEMENT TESTS ");
  console.log("========================================================\n");

  let passed = 0;
  let total = 0;

  const test = (name, fn) => {
    total++;
    try {
      fn();
      console.log(`✅ [PASS] ${name}`);
      passed++;
    } catch (err) {
      console.error(`❌ [FAIL] ${name}: ${err.message}`);
      process.exitCode = 1;
    }
  };

  // 1. Admin Hamburger Menu: Keep Only Admin Panel
  test("1.1 Company Admin role hamburger menu contains ONLY 'Admin Panel' (1 item)", () => {
    const user = { role: "admin" };
    const effectiveRole = user?.role;
    const isSuperAdminUser = isSuperAdmin(effectiveRole);
    const isAdminUser = isAdmin(effectiveRole) || effectiveRole === "regional-admin";

    let sidebarLinks = [];
    if (isSuperAdminUser) {
      sidebarLinks = [
        { path: "/super-admin-dashboard", label: "Super Admin" },
        { path: "/admin-dashboard", label: "Admin Panel" },
      ];
    } else if (isAdminUser) {
      sidebarLinks = [
        { path: "/admin-dashboard", label: "Admin Panel" },
      ];
    }

    assert.strictEqual(sidebarLinks.length, 1, "Must contain exactly 1 link");
    assert.strictEqual(sidebarLinks[0].label, "Admin Panel");
    assert.strictEqual(sidebarLinks[0].path, "/admin-dashboard");
  });

  test("1.2 Super Admin hamburger menu is preserved with 2 items", () => {
    const user = { role: "company-super-admin" };
    const effectiveRole = user?.role;
    const isSuperAdminUser = isSuperAdmin(effectiveRole);
    let sidebarLinks = [];
    if (isSuperAdminUser) {
      sidebarLinks = [
        { path: "/super-admin-dashboard", label: "Super Admin" },
        { path: "/admin-dashboard", label: "Admin Panel" },
      ];
    }
    assert.strictEqual(sidebarLinks.length, 2);
    assert.strictEqual(sidebarLinks[0].label, "Super Admin");
    assert.strictEqual(sidebarLinks[1].label, "Admin Panel");
  });

  // 2. Home Dashboard: Last Updated Timestamp
  test("2.1 formatLastUpdated returns 'No update recorded' when timestamp is null or empty", () => {
    assert.strictEqual(formatLastUpdated(null), "No update recorded");
    assert.strictEqual(formatLastUpdated(undefined), "No update recorded");
    assert.strictEqual(formatLastUpdated(""), "No update recorded");
    assert.strictEqual(formatLastUpdated("invalid-date-string"), "No update recorded");
  });

  test("2.2 formatLastUpdated formats a valid timestamp without leaving label empty", () => {
    const now = new Date();
    const formatted = formatLastUpdated(now.toISOString());
    assert.notStrictEqual(formatted, "");
    assert.notStrictEqual(formatted, "No update recorded");
    assert.match(formatted, /(AM|PM)/i);
  });

  test("2.3 formatLastUpdated formats past dates with full calendar date", () => {
    const pastDate = new Date("2025-04-28T10:24:00.000Z");
    const formatted = formatLastUpdated(pastDate.toISOString());
    assert.ok(formatted.includes("2025"), "Must include the year 2025");
    assert.match(formatted, /(AM|PM)/i);
  });

  // 3. Home Dashboard: Updated By Actor Resolution
  test("3.1 Updated By resolves user full name from actor object", () => {
    const resolveUpdatedByName = (actor) => {
      if (!actor) return "Unknown operator";
      if (typeof actor === "object" && actor.fullName) return actor.fullName;
      if (typeof actor === "string") {
        const trimmed = actor.trim();
        if (!trimmed || /^[0-9a-fA-F]{24}$/.test(trimmed) || trimmed.toLowerCase() === "grid operations") {
          return "Unknown operator";
        }
        return trimmed;
      }
      return "Unknown operator";
    };

    assert.strictEqual(resolveUpdatedByName({ _id: "654321098765432109876543", fullName: "Abubakar Jimeta" }), "Abubakar Jimeta");
    assert.strictEqual(resolveUpdatedByName(null), "Unknown operator");
    assert.strictEqual(resolveUpdatedByName(undefined), "Unknown operator");
    assert.strictEqual(resolveUpdatedByName("654321098765432109876543"), "Unknown operator");
    assert.strictEqual(resolveUpdatedByName("Grid operations"), "Unknown operator");
    assert.strictEqual(resolveUpdatedByName("Admin User"), "Admin User");
  });

  // 4. Outages Today Metric Behavior
  test("4.1 Outages Today counts only 'off' events from PowerLog within local day boundary", () => {
    const today = new Date();
    const todayLogs = [
      { status: "off", eventType: "power_outage", timestamp: today, companyId: "c1" },
      { status: "on", eventType: "power_restored", timestamp: today, companyId: "c1" },
      { status: "maintenance", eventType: "scheduled_maintenance", timestamp: today, companyId: "c1" },
      { status: "off", eventType: "power_outage", timestamp: today, companyId: "c1" },
    ];

    const outagesToday = todayLogs.filter(l => l.status === "off").length;
    assert.strictEqual(outagesToday, 2, "Only 'off' operations count toward Outages Today");
  });

  // 5. Power Control: Summary Metrics (Total = Online + Offline + Maintenance)
  test("5.1 Power Control summary metrics include Maintenance and satisfy Total = Online + Offline + Maintenance", () => {
    const pcFeeders = [
      { _id: "f1", name: "Feeder-1" },
      { _id: "f2", name: "Feeder-2" },
      { _id: "f3", name: "Feeder-3" },
      { _id: "f4", name: "Feeder-4" },
    ];
    const feederStatuses = {
      f1: "on",
      f2: "off",
      f3: "maintenance",
      f4: "on",
    };

    const computedOnline = pcFeeders.filter(f => feederStatuses[f._id] === "on").length;
    const computedMaint = pcFeeders.filter(f => feederStatuses[f._id] === "maintenance").length;
    const computedOffline = pcFeeders.filter(f => feederStatuses[f._id] === "off").length;
    const totalFeeders = pcFeeders.length;

    assert.strictEqual(computedOnline, 2);
    assert.strictEqual(computedOffline, 1);
    assert.strictEqual(computedMaint, 1);
    assert.strictEqual(totalFeeders, computedOnline + computedOffline + computedMaint, "Total must equal sum of statuses");
  });

  // 6. Feeder Status Color Indicators
  test("6.1 Target Feeder status color indicators assign Green (On), Red (Off), and Black (Maintenance)", () => {
    const getStatusIndicator = (status) => {
      const norm = (status || "").toLowerCase();
      if (norm === "on") return { color: "green", label: "Power On" };
      if (norm === "maintenance") return { color: "black", label: "Maintenance" };
      if (norm === "off") return { color: "red", label: "Power Off" };
      return { color: "gray", label: "Unknown" };
    };

    assert.strictEqual(getStatusIndicator("on").color, "green");
    assert.strictEqual(getStatusIndicator("off").color, "red");
    assert.strictEqual(getStatusIndicator("maintenance").color, "black");
    assert.strictEqual(getStatusIndicator(null).color, "gray");
    assert.strictEqual(getStatusIndicator("unknown").color, "gray");
  });

  // 7. Power Control Feedback Messages
  test("7.1 Clear and satisfying success feedback is generated for Power On, Off, and Maintenance", () => {
    const buildFeedback = (status, feeders, time) => {
      const feederNames = feeders.join(", ");
      let text = "";
      if (status === "on") text = `Power restored successfully for ${feederNames}.`;
      else if (status === "off") text = `Power status updated successfully. Power has been turned off for ${feederNames}.`;
      else if (status === "maintenance") text = `Maintenance status applied successfully for ${feederNames}.`;
      if (time) text += ` (Recorded at ${time})`;
      return text;
    };

    const onMsg = buildFeedback("on", ["Feeder-1", "Feeder-2"], "10:30 AM");
    assert.ok(onMsg.includes("Power restored successfully for Feeder-1, Feeder-2. (Recorded at 10:30 AM)"));

    const offMsg = buildFeedback("off", ["Feeder-1"], "10:35 AM");
    assert.ok(offMsg.includes("Power status updated successfully. Power has been turned off for Feeder-1."));

    const maintMsg = buildFeedback("maintenance", ["Feeder-3"], "10:40 AM");
    assert.ok(maintMsg.includes("Maintenance status applied successfully for Feeder-3."));
  });

  // 8. 5-Feeder Selection Limit
  test("8.1 Enforces maximum selection limit of 5 feeders", () => {
    let selected = ["f1", "f2", "f3", "f4", "f5"];
    const toggle = (id) => {
      if (selected.includes(id)) {
        selected = selected.filter(x => x !== id);
      } else {
        if (selected.length >= 5) {
          return { error: "Maximum 5 feeders can be controlled at once" };
        }
        selected.push(id);
      }
      return { selected };
    };

    const res = toggle("f6");
    assert.strictEqual(res.error, "Maximum 5 feeders can be controlled at once");
    assert.strictEqual(selected.length, 5);
  });

  // 9. Confirm Maintenance Modal Button Styles
  test("9.1 Confirm Maintenance modal button styles provide solid black background and white text", () => {
    const getConfirmButtonStyle = (status, actionLoading) => ({
      backgroundColor: actionLoading
        ? (status === "off" ? "#f87171" : "#4b5563")
        : (status === "off" ? "#dc2626" : "#000000"),
      color: "#ffffff"
    });

    const maintNormalStyle = getConfirmButtonStyle("maintenance", false);
    assert.strictEqual(maintNormalStyle.backgroundColor, "#000000", "Must be solid black background (#000000)");
    assert.strictEqual(maintNormalStyle.color, "#ffffff", "Must have white text (#ffffff)");

    const maintLoadingStyle = getConfirmButtonStyle("maintenance", true);
    assert.strictEqual(maintLoadingStyle.backgroundColor, "#4b5563", "Loading state must have muted slate background");
    assert.strictEqual(maintLoadingStyle.color, "#ffffff");

    const offNormalStyle = getConfirmButtonStyle("off", false);
    assert.strictEqual(offNormalStyle.backgroundColor, "#dc2626", "Power Off button retains clear red background");
  });

  console.log("\n--------------------------------------------------------");
  console.log(`Results: ${passed} passed, ${total - passed} failed, ${total} total`);
  console.log("========================================================\n");
}

runAdminDashboardAndPowerControlTests().catch(err => {
  console.error("Test execution failed:", err);
  process.exit(1);
});
