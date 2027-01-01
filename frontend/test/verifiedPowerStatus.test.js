import test from "node:test";
import assert from "node:assert/strict";
import { unknownPowerStatus, resolveDisplayedStatus } from "../src/utils/verifiedPowerStatus.js";
test("missing/unavailable/unverified status is unknown, never ON or OFF", () => {
  for (const value of [null, undefined, unknownPowerStatus(), { status: "on", isActive: true },
    { status: "off", lastUpdated: "invalid" }, { status: "on", availability: "unavailable", lastUpdated: "2026-12-31T12:00:00Z" }]) {
    assert.equal(resolveDisplayedStatus(value), "unknown");
  }
});
test("only recorded enumerated status and timestamp are displayed", () => {
  for (const status of ["on","off","maintenance"]) assert.equal(resolveDisplayedStatus({ status, lastUpdated: "2026-12-31T12:00:00Z" }), status);
  assert.equal(resolveDisplayedStatus({ status: "on", lastUpdated: "2026-12-31T12:00:00Z" }, "offline"), "unknown");
});
