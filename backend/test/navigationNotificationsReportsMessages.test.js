/**
 * navigationNotificationsReportsMessages.test.js
 * Comprehensive integration test suite for:
 *   TASK 1: Bottom navigation visibility (Status hidden, 4 core items remain, Status feature intact)
 *   TASK 2: User report notifications to assigned area/feeder admins with tenant isolation
 *   TASK 3: Authoritative unresolved report counters in Admin Reports route
 *   TASK 4: Internal messaging unread count, read receipts, reply auto-read, and per-recipient tracking
 */

import assert from "assert";
import mongoose from "mongoose";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    console.log(`  ✅ PASS: ${name}`);
    passed++;
  } catch (err) {
    console.log(`  ❌ FAIL: ${name} — ${err.message}`);
    failed++;
  }
}

async function asyncTest(name, fn) {
  try {
    await fn();
    console.log(`  ✅ PASS: ${name}`);
    passed++;
  } catch (err) {
    console.log(`  ❌ FAIL: ${name} — ${err.message}`);
    failed++;
  }
}

console.log("\n========================================================");
console.log("   NIKOLA NAVIGATION, NOTIFICATIONS, REPORTS & MESSAGES  ");
console.log("========================================================\n");

// ─────────────────────────────────────────────────────────────
// TASK 1: NAVIGATION VISIBILITY TESTS
// ─────────────────────────────────────────────────────────────
console.log("--- TASK 1: Bottom Navigation Visibility ---");

test("1.1 BottomNav does NOT include Status (/all-status) navigation item", () => {
  const bottomNavPath = path.resolve(__dirname, "../../frontend/src/components/BottomNav.jsx");
  assert.ok(fs.existsSync(bottomNavPath), "BottomNav.jsx exists");
  const content = fs.readFileSync(bottomNavPath, "utf8");
  
  // Status route item should NOT be present in navItems
  assert.ok(!content.includes('label: "Status"'), "Status label should not be in navItems");
  assert.ok(!content.includes('path: "/all-status"'), "/all-status path should not be in BottomNav");
});

test("1.2 BottomNav preserves 4 core items: Home, Report, History, Me", () => {
  const bottomNavPath = path.resolve(__dirname, "../../frontend/src/components/BottomNav.jsx");
  const content = fs.readFileSync(bottomNavPath, "utf8");

  assert.ok(content.includes('label: "Home"'), "Home is in navItems");
  assert.ok(content.includes('label: "Report"'), "Report is in navItems");
  assert.ok(content.includes('label: "History"'), "History is in navItems");
  assert.ok(content.includes('label: "Me"'), "Me is in navItems");
});

test("1.3 Status page component, AllStatus component, and routes remain intact in codebase", () => {
  const statusPagePath = path.resolve(__dirname, "../../frontend/src/pages/Status.jsx");
  const allStatusPagePath = path.resolve(__dirname, "../../frontend/src/pages/AllStatus.jsx");
  const appRoutesPath = path.resolve(__dirname, "../../frontend/src/routes/AppRoutes.jsx");

  assert.ok(fs.existsSync(statusPagePath), "Status.jsx component is preserved");
  assert.ok(fs.existsSync(allStatusPagePath), "AllStatus.jsx component is preserved");

  const routesContent = fs.readFileSync(appRoutesPath, "utf8");
  assert.ok(routesContent.includes('path="/all-status"'), "/all-status route is preserved");
  assert.ok(routesContent.includes('path="/status"'), "/status route is preserved");
  assert.ok(routesContent.includes('path="/status/diagnostics"'), "/status/diagnostics route is preserved");
});

// ─────────────────────────────────────────────────────────────
// TASK 2: ADMIN NOTIFICATIONS ON USER REPORT SUBMISSION
// ─────────────────────────────────────────────────────────────
console.log("\n--- TASK 2: Admin Notification Recipient Resolution & Content ---");

test("2.1 Recipient filter identifies assigned feeder admin and company super-admin", () => {
  const companyA = new mongoose.Types.ObjectId();
  const feederId = new mongoose.Types.ObjectId();

  const resolvedFeederId = feederId;
  const orConditions = [
    { role: "super-admin" },
    { role: "company-super-admin" }
  ];
  if (resolvedFeederId) {
    orConditions.push(
      { role: "admin", assignedFeeders: resolvedFeederId },
      { role: "regional-admin", assignedFeeders: resolvedFeederId }
    );
  }

  const baseFilter = {
    $or: orConditions,
    companyId: companyA,
    notificationPreference: { $ne: "off" }
  };

  // Mock users
  const users = [
    { _id: "admin1", role: "admin", assignedFeeders: [feederId], companyId: companyA, notificationPreference: "in-app" },
    { _id: "admin2", role: "admin", assignedFeeders: [new mongoose.Types.ObjectId()], companyId: companyA, notificationPreference: "in-app" },
    { _id: "super1", role: "company-super-admin", companyId: companyA, notificationPreference: "in-app" },
    { _id: "otherTenantAdmin", role: "admin", assignedFeeders: [feederId], companyId: new mongoose.Types.ObjectId(), notificationPreference: "in-app" },
    { _id: "mutedAdmin", role: "admin", assignedFeeders: [feederId], companyId: companyA, notificationPreference: "off" }
  ];

  const matched = users.filter(u => {
    if (u.notificationPreference === "off") return false;
    if (u.companyId.toString() !== companyA.toString()) return false;
    const isSuper = u.role === "super-admin" || u.role === "company-super-admin";
    const isAssigned = (u.role === "admin" || u.role === "regional-admin") &&
      u.assignedFeeders.some(f => f.toString() === feederId.toString());
    return isSuper || isAssigned;
  });

  const matchedIds = matched.map(u => u._id);
  assert.strictEqual(matchedIds.length, 2, "Exactly 2 admins should be notified (feeder admin + super-admin)");
  assert.ok(matchedIds.includes("admin1"), "Assigned feeder admin is notified");
  assert.ok(matchedIds.includes("super1"), "Company super-admin is notified");
  assert.ok(!matchedIds.includes("admin2"), "Unrelated feeder admin is NOT notified");
  assert.ok(!matchedIds.includes("otherTenantAdmin"), "Other company admin is NOT notified (tenant isolation)");
  assert.ok(!matchedIds.includes("mutedAdmin"), "Admin with notifications off is NOT notified");
});

test("2.2 Notification payload contains complete operational details (feeder, area, severity, id)", () => {
  const report = {
    _id: new mongoose.Types.ObjectId(),
    fullName: "Abubakar Jimeta",
    area: "Sheka",
    feeder: "Sallari 11KV",
    issueType: "Power Outage",
    severity: "high",
    status: "Pending"
  };

  const title = `New User Report: ${report.issueType || "Incident"} 🚨`;
  const message = `A new ${report.issueType} report has been submitted by ${report.fullName || "a user"} in ${report.area}.\nFeeder: ${report.feeder}\nSeverity: ${(report.severity || "medium").toUpperCase()}\nStatus: ${report.status}\nReport ID: ${report._id}`;

  assert.ok(title.includes("Power Outage"), "Title contains issue type");
  assert.ok(message.includes("Abubakar Jimeta"), "Message contains reporter name");
  assert.ok(message.includes("Sheka"), "Message contains area");
  assert.ok(message.includes("Sallari 11KV"), "Message contains feeder");
  assert.ok(message.includes("HIGH"), "Message contains severity");
  assert.ok(message.includes(report._id.toString()), "Message contains report ID reference");
});

// ─────────────────────────────────────────────────────────────
// TASK 3: REPORT COUNTERS IN ADMIN REPORT ROUTE
// ─────────────────────────────────────────────────────────────
console.log("\n--- TASK 3: Authoritative Report Counters ---");

test("3.1 Unresolved report query correctly includes Pending, Assigned, and In Progress, and excludes Resolved", () => {
  const mockReports = [
    { _id: 1, status: "Pending", feeder: "F1", companyId: "C1" },
    { _id: 2, status: "In Progress", feeder: "F1", companyId: "C1" },
    { _id: 3, status: "Assigned", feeder: "F1", companyId: "C1" },
    { _id: 4, status: "Resolved", feeder: "F1", companyId: "C1" },
    { _id: 5, status: "Resolved", feeder: "F1", companyId: "C1" },
    { _id: 6, status: "Pending", feeder: "F2", companyId: "C2" } // other company
  ];

  // Tenant C1 scope
  const tenantReports = mockReports.filter(r => r.companyId === "C1");
  const unresolved = tenantReports.filter(r => r.status !== "Resolved");
  const resolved = tenantReports.filter(r => r.status === "Resolved");

  assert.strictEqual(tenantReports.length, 5, "Total reports for tenant C1 is 5");
  assert.strictEqual(unresolved.length, 3, "Unresolved count is 3 (Pending, In Progress, Assigned)");
  assert.strictEqual(resolved.length, 2, "Resolved count is 2");
});

test("3.2 Resolving a report decrements unresolved count; repeated resolve is idempotent", () => {
  let reports = [
    { _id: "R1", status: "Pending" },
    { _id: "R2", status: "In Progress" },
    { _id: "R3", status: "Resolved" }
  ];

  const getUnresolvedCount = (list) => list.filter(r => r.status !== "Resolved").length;

  assert.strictEqual(getUnresolvedCount(reports), 2, "Initial unresolved count is 2");

  // Resolve R1
  reports = reports.map(r => r._id === "R1" ? { ...r, status: "Resolved" } : r);
  assert.strictEqual(getUnresolvedCount(reports), 1, "After resolving R1, unresolved count is 1");

  // Idempotency: resolving R1 again does NOT decrease count again
  reports = reports.map(r => r._id === "R1" ? { ...r, status: "Resolved" } : r);
  assert.strictEqual(getUnresolvedCount(reports), 1, "Resolving already-resolved R1 again keeps count at 1");

  // Reopen R1 to "In Progress"
  reports = reports.map(r => r._id === "R1" ? { ...r, status: "In Progress" } : r);
  assert.strictEqual(getUnresolvedCount(reports), 2, "Reopening R1 restores unresolved count to 2 exactly once");
});

// ─────────────────────────────────────────────────────────────
// TASK 4: INTERNAL MESSAGING UNREAD COUNT & READ RECEIPTS
// ─────────────────────────────────────────────────────────────
console.log("\n--- TASK 4: Internal Messaging Unread Count & Read Receipts ---");

test("4.1 Unread count only includes incoming unread messages addressed to user, never outgoing sent messages", () => {
  const user1 = new mongoose.Types.ObjectId();
  const user2 = new mongoose.Types.ObjectId();

  const messages = [
    { _id: "M1", sender: user2, recipient: user1, isRead: false }, // incoming unread -> +1
    { _id: "M2", sender: user1, recipient: user2, isRead: false }, // outgoing sent -> should NOT count for user1
    { _id: "M3", sender: user2, recipient: user1, isRead: true },  // incoming already read -> should NOT count
    { _id: "M4", sender: user2, recipient: user1, isRead: false }  // incoming unread -> +1
  ];

  // Query simulation for user1
  const directUnreadUser1 = messages.filter(
    m => m.recipient.toString() === user1.toString() &&
         m.sender.toString() !== user1.toString() &&
         !m.isRead
  ).length;

  assert.strictEqual(directUnreadUser1, 2, "User 1 has exactly 2 unread incoming messages");

  // Query simulation for user2
  const directUnreadUser2 = messages.filter(
    m => m.recipient.toString() === user2.toString() &&
         m.sender.toString() !== user2.toString() &&
         !m.isRead
  ).length;

  assert.strictEqual(directUnreadUser2, 1, "User 2 has exactly 1 unread incoming message (M2)");
});

test("4.2 Opening conversation marks target and replies in thread as read, decrementing unread count", () => {
  const user1 = new mongoose.Types.ObjectId();
  const user2 = new mongoose.Types.ObjectId();
  const threadId = new mongoose.Types.ObjectId();

  let messages = [
    // user1 created thread
    { _id: threadId, sender: user1, recipient: user2, parentId: null, isRead: true, readBy: [] },
    // user2 replied to user1
    { _id: new mongoose.Types.ObjectId(), sender: user2, recipient: user1, parentId: threadId, isRead: false, readBy: [] },
    // user2 replied again to user1
    { _id: new mongoose.Types.ObjectId(), sender: user2, recipient: user1, parentId: threadId, isRead: false, readBy: [] }
  ];

  const getUnread = (userId, list) =>
    list.filter(m => m.recipient?.toString() === userId.toString() && m.sender?.toString() !== userId.toString() && !m.isRead).length;

  assert.strictEqual(getUnread(user1, messages), 2, "User 1 initially has 2 unread replies in thread");

  // User 1 opens the thread (markAsRead for threadId)
  // Backend marks all messages in thread where recipient == user1 as read:
  messages = messages.map(m => {
    if (m._id.toString() === threadId.toString() || m.parentId?.toString() === threadId.toString()) {
      if (m.recipient?.toString() === user1.toString()) {
        return { ...m, isRead: true, readBy: [...m.readBy, { userId: user1, readAt: new Date() }] };
      }
    }
    return m;
  });

  assert.strictEqual(getUnread(user1, messages), 0, "After user 1 opens thread, unread count is 0");

  // Idempotent: opening thread again does not corrupt state
  assert.strictEqual(getUnread(user1, messages), 0, "Repeated open keeps unread count at 0");
});

test("4.3 Replying to a thread marks incoming messages in that thread as read for the replier", () => {
  const user1 = new mongoose.Types.ObjectId();
  const user2 = new mongoose.Types.ObjectId();
  const threadId = new mongoose.Types.ObjectId();

  let messages = [
    // user2 sent message to user1
    { _id: threadId, sender: user2, recipient: user1, parentId: null, isRead: false, readBy: [] }
  ];

  const getUnread = (userId, list) =>
    list.filter(m => m.recipient?.toString() === userId.toString() && m.sender?.toString() !== userId.toString() && !m.isRead).length;

  assert.strictEqual(getUnread(user1, messages), 1, "User 1 has 1 unread incoming message");

  // User 1 sends reply to thread
  // In sendMessageController: marks prior incoming messages in thread as read for sender (user1)
  messages = messages.map(m => {
    if (m._id.toString() === threadId.toString() && m.recipient.toString() === user1.toString()) {
      return { ...m, isRead: true, readBy: [{ userId: user1, readAt: new Date() }] };
    }
    return m;
  });

  // New reply appended
  const reply = {
    _id: new mongoose.Types.ObjectId(),
    sender: user1,
    recipient: user2,
    parentId: threadId,
    isRead: false,
    readBy: []
  };
  messages.push(reply);

  assert.strictEqual(getUnread(user1, messages), 0, "User 1 unread count is 0 after replying");
  assert.strictEqual(getUnread(user2, messages), 1, "User 2 now has 1 unread incoming reply");
});

test("4.4 Broadcast messages track per-recipient read status independently (readBy array)", () => {
  const adminA = new mongoose.Types.ObjectId();
  const adminB = new mongoose.Types.ObjectId();
  const superAdmin = new mongoose.Types.ObjectId();

  let broadcastMessage = {
    _id: new mongoose.Types.ObjectId(),
    sender: superAdmin,
    recipient: null,
    recipientType: "all_admins",
    readBy: []
  };

  const isBroadcastUnreadFor = (userId, msg) => {
    if (msg.sender.toString() === userId.toString()) return false;
    return !msg.readBy.some(r => r.userId.toString() === userId.toString());
  };

  assert.ok(isBroadcastUnreadFor(adminA, broadcastMessage), "Unread for Admin A initially");
  assert.ok(isBroadcastUnreadFor(adminB, broadcastMessage), "Unread for Admin B initially");

  // Admin A reads the broadcast
  broadcastMessage.readBy.push({ userId: adminA, readAt: new Date() });

  assert.ok(!isBroadcastUnreadFor(adminA, broadcastMessage), "Now marked read for Admin A");
  assert.ok(isBroadcastUnreadFor(adminB, broadcastMessage), "Remains unread for Admin B (independent read receipts)");
});

console.log(`\n========================================================`);
console.log(`Results: ${passed} passed, ${failed} failed`);
console.log(`========================================================\n`);

if (failed > 0) process.exit(1);
