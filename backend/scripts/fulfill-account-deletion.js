// Intentionally manual; never run a bulk deletion. Default is read-only.
// Keep actual audited fulfillment separated from deployment.
import mongoose from "mongoose";
import { coreDeletionPlan, eraseCoreConsumerRecords } from "../services/accountDeletionFulfillment.js";
import User from "../models/UserModel.js";
import { revokeUserMobileSessions } from "../services/mobileSessions.js";
import { readFile } from "node:fs/promises";
const [reference, userId, expectedDb, mode, countsFile] = process.argv.slice(2);
if (!reference || !/^[a-f0-9-]{36}$/i.test(reference) || !mongoose.isValidObjectId(userId) || !expectedDb ||
    !["--dry-run","--freeze","--apply"].includes(mode) || (mode==="--apply"&&!countsFile)) throw new Error("Usage: node scripts/fulfill-account-deletion.js REFERENCE USER_ID EXPECTED_DB --dry-run | --freeze | --apply REVIEWED_COUNTS.json");
if (!process.env.MONGO_URI && !process.env.MONGODB_URI) throw new Error("Explicit dedicated database URI required");
try {
  await mongoose.connect(process.env.MONGO_URI || process.env.MONGODB_URI, {autoCreate:false,autoIndex:false});
  if (mongoose.connection.db.databaseName !== expectedDb) throw new Error("Database mismatch");
  if (mode === "--dry-run") {
    const p=await coreDeletionPlan(reference,userId);
    console.log(JSON.stringify(p.counts,null,2));
  } else if (mode === "--freeze") {
    const plan = await coreDeletionPlan(reference,userId);
    const result = await User.updateOne({_id:plan.user._id,role:"user",companyId:plan.request.companyId},{$set:{isActive:false,deviceTokens:[]},$inc:{authVersion:1}});
    if (result.matchedCount !== 1) throw new Error("Exact consumer account freeze failed");
    await revokeUserMobileSessions(plan.user._id);
    console.log("Exact reviewed consumer frozen; confirm socket disconnection and quiescence before apply.");
  } else {
    const counts=JSON.parse(await readFile(countsFile,"utf8"));
    console.log(JSON.stringify({coreErased:await eraseCoreConsumerRecords(reference,userId,counts),requestStatus:"in_review"},null,2));
  }
} finally { await mongoose.disconnect(); }
