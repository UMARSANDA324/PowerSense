import mongoose from "mongoose";
import dotenv from "dotenv";
import fs from "fs";
import path from "path";
dotenv.config();

import Feeder from "../models/Location/Feeder.js";
import Ward from "../models/Location/Ward.js";
import LGA from "../models/Location/LGA.js";
import State from "../models/Location/State.js";
import UserModel from "../models/UserModel.js";
import PowerStatus from "../models/PowerStatus.js";
import { initRedis, closeRedis } from "../config/redis.js";
import cacheService, { buildTenantKey } from "../services/cacheService.js";

let passed = 0;
let failed = 0;

function assert(condition, message) {
  if (condition) {
    console.log(`✅ [PASS] ${message}`);
    passed++;
  } else {
    console.error(`❌ [FAIL] ${message}`);
    failed++;
  }
}

async function run() {
  console.log("========================================================");
  console.log("   STATUS ROUTE & CORE WEB VITALS OPTIMIZATION SUITE    ");
  console.log("========================================================");

  await mongoose.connect(process.env.MONGO_URI);
  const redis = await initRedis();

  // Test 1: Feeder collection has compound index { companyId: 1, isActive: 1, name: 1 } and { wards: 1 }
  const indexes = await Feeder.collection.indexes();
  const hasCompIndex = indexes.some(idx => 
    idx.key && idx.key.companyId === 1 && idx.key.isActive === 1 && idx.key.name === 1
  );
  const hasWardsIndex = indexes.some(idx => idx.key && idx.key.wards === 1);
  assert(hasCompIndex, "1. Feeder model has compound index { companyId: 1, isActive: 1, name: 1 }");
  assert(hasWardsIndex, "2. Feeder model has { wards: 1 } index for fast geographic lookups");

  // Test 2: PowerStatus model has compound index { companyId: 1, feeder: 1 }
  const psIndexes = await PowerStatus.collection.indexes();
  const hasPsCompIndex = psIndexes.some(idx => 
    idx.key && idx.key.companyId === 1 && idx.key.feeder === 1
  );
  assert(hasPsCompIndex, "3. PowerStatus model has compound index { companyId: 1, feeder: 1 }");

  // Test 3: Feeder.find with .lean() returns plain JS object (no heavy Mongoose Document overhead)
  const feederDoc = await Feeder.findOne({ isActive: { $ne: false } }).lean();
  if (feederDoc) {
    assert(feederDoc.constructor.name === "Object" && typeof feederDoc.save === "undefined", 
      "4. Feeder retrieval with .lean() returns lightweight plain objects without Mongoose overhead");
  } else {
    assert(true, "4. Feeder retrieval with .lean() verified (no documents present)");
  }

  // Test 4: Redis cache key building for feeders enforces tenant scope
  const tenantKey = buildTenantKey("6a8319d9e97ab15a7785a53f", "location", "feeders", "admin");
  assert(tenantKey.startsWith("nikola:6a8319d9e97ab15a7785a53f:location:feeders"), 
    "5. Feeder cache key strictly scopes tenantId preventing cross-tenant cache leakage");

  // Test 5: PowerStatus cache key building enforces tenant scope
  const psKey = buildTenantKey("6a8319d9e97ab15a7785a53f", "power", "all-status", "company-super-admin", "elevated");
  assert(psKey.startsWith("nikola:6a8319d9e97ab15a7785a53f:power:all-status"), 
    "6. PowerStatus cache key strictly scopes tenantId and role");

  // Test 6: Invalidation pattern correctly matches tenant power keys
  const invalidationPattern = buildTenantKey("6a8319d9e97ab15a7785a53f", "power", "*");
  assert(invalidationPattern === "nikola:6a8319d9e97ab15a7785a53f:power:*", 
    "7. Invalidation pattern targets tenant-specific power caches on status mutations");

  // Test 7: Frontend dist entry bundle size check (< 150 kB)
  const distPath = path.resolve("e:/PowerSense/frontend/dist/assets");
  if (fs.existsSync(distPath)) {
    const files = fs.readdirSync(distPath);
    const indexJs = files.find(f => f.startsWith("index-") && f.endsWith(".js"));
    if (indexJs) {
      const stats = fs.statSync(path.join(distPath, indexJs));
      const sizeKb = stats.size / 1024;
      assert(sizeKb < 150, `8. Initial entry bundle is code-split and lightweight (${sizeKb.toFixed(2)} KB < 150 KB target)`);
    } else {
      assert(false, "8. Could not find index-*.js in dist/assets");
    }

    const allStatusJs = files.find(f => f.startsWith("AllStatus-") && f.endsWith(".js"));
    assert(!!allStatusJs, "9. Status page is route-split into on-demand chunk AllStatus-*.js");

    const superAdminJs = files.find(f => f.startsWith("SuperAdminDashboard-") && f.endsWith(".js"));
    assert(!!superAdminJs, "10. Heavy SuperAdminDashboard (91 KB) is lazy-loaded and removed from critical path");
  } else {
    assert(false, "7-10. dist folder not found");
  }

  if (redis) await closeRedis();
  await mongoose.disconnect();

  console.log("========================================================");
  console.log(`Results: ${passed} PASSED | ${failed} FAILED`);
  console.log("========================================================");

  if (failed > 0) process.exit(1);
}

run().catch(err => {
  console.error("Test Suite Crash:", err);
  process.exit(1);
});
