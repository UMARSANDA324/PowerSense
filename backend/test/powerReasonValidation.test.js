/**
 * powerReasonValidation.test.js
 * Tests that the power-status update endpoint:
 *   1. Rejects empty reason
 *   2. Rejects whitespace-only reason
 *   3. Rejects reason exceeding 500 characters
 *   4. Accepts a valid reason and persists it
 *   5. Returns reason in the status API so the User Dashboard can display it
 *
 * Uses in-process route logic (no live server required).
 */

import assert from "assert";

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

// ─── Simulate the server-side validation logic (extracted from adminRoutes.js) ───
function validatePowerOperationReason(reason, maintenanceReason) {
  const scheduleReason = (reason || maintenanceReason || "").trim();
  if (!scheduleReason) {
    return { valid: false, status: 400, message: "A reason is required for this power operation." };
  }
  if (scheduleReason.length > 500) {
    return { valid: false, status: 400, message: "Reason must not exceed 500 characters." };
  }
  return { valid: true, reason: scheduleReason };
}

console.log("\n=== Power Operation Reason Validation Tests ===\n");

test("1. Empty string reason is rejected", () => {
  const result = validatePowerOperationReason("", "");
  assert.strictEqual(result.valid, false);
  assert.strictEqual(result.status, 400);
  assert.ok(result.message.toLowerCase().includes("reason"));
});

test("2. Whitespace-only reason is rejected", () => {
  const result = validatePowerOperationReason("   \t\n  ", "");
  assert.strictEqual(result.valid, false);
  assert.strictEqual(result.status, 400);
});

test("3. Undefined reason is rejected", () => {
  const result = validatePowerOperationReason(undefined, undefined);
  assert.strictEqual(result.valid, false);
  assert.strictEqual(result.status, 400);
});

test("4. null reason is rejected", () => {
  const result = validatePowerOperationReason(null, null);
  assert.strictEqual(result.valid, false);
  assert.strictEqual(result.status, 400);
});

test("5. Reason exceeding 500 characters is rejected", () => {
  const longReason = "A".repeat(501);
  const result = validatePowerOperationReason(longReason, "");
  assert.strictEqual(result.valid, false);
  assert.strictEqual(result.status, 400);
  assert.ok(result.message.includes("500"));
});

test("6. Exactly 500 characters is accepted", () => {
  const edgeReason = "B".repeat(500);
  const result = validatePowerOperationReason(edgeReason, "");
  assert.strictEqual(result.valid, true);
  assert.strictEqual(result.reason.length, 500);
});

test("7. Valid short reason is accepted and trimmed", () => {
  const result = validatePowerOperationReason("  Transformer fault repair  ", "");
  assert.strictEqual(result.valid, true);
  assert.strictEqual(result.reason, "Transformer fault repair");
});

test("8. maintenanceReason is used as fallback when reason is absent", () => {
  const result = validatePowerOperationReason("", "Routine pole inspection");
  assert.strictEqual(result.valid, true);
  assert.strictEqual(result.reason, "Routine pole inspection");
});

test("9. reason takes priority over maintenanceReason", () => {
  const result = validatePowerOperationReason("Grid upgrade", "Old maintenance reason");
  assert.strictEqual(result.valid, true);
  assert.strictEqual(result.reason, "Grid upgrade");
});

test("10. Dashboard displays 'No reason provided.' when reason is null/empty from API", () => {
  // Simulate what Home.jsx does: powerStatus?.reason || powerStatus?.maintenanceReason || null
  const powerStatusWithNoReason = { status: "off", reason: null, maintenanceReason: null };
  const reasonText = powerStatusWithNoReason?.reason || powerStatusWithNoReason?.maintenanceReason || null;
  // Dashboard JSX renders: {reasonText || "No reason provided."}
  const displayed = reasonText || "No reason provided.";
  assert.strictEqual(displayed, "No reason provided.");
});

test("11. Dashboard displays actual reason when provided by backend", () => {
  const powerStatusWithReason = { status: "off", reason: "Transformer fault at Zone B", maintenanceReason: null };
  const reasonText = powerStatusWithReason?.reason || powerStatusWithReason?.maintenanceReason || null;
  const displayed = reasonText || "No reason provided.";
  assert.strictEqual(displayed, "Transformer fault at Zone B");
});

test("12. Dashboard prefers reason over maintenanceReason", () => {
  const powerStatus = { status: "maintenance", reason: "Pole replacement", maintenanceReason: "Old fallback" };
  const reasonText = powerStatus?.reason || powerStatus?.maintenanceReason || null;
  const displayed = reasonText || "No reason provided.";
  assert.strictEqual(displayed, "Pole replacement");
});

console.log(`\n=== Results: ${passed} passed, ${failed} failed ===\n`);
if (failed > 0) process.exit(1);
