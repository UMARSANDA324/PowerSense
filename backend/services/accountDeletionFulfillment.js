import CompanyMessage from "../models/CompanyMessage.js";
import mongoose from "mongoose";
import AccountDeletionRequest from "../models/AccountDeletionRequest.js";
import User from "../models/UserModel.js";
import Report from "../models/Report.js";
import Notification from "../models/Notification.js";
import MobileSession from "../models/MobileSession.js";
import DevicePushRegistration from "../models/DevicePushRegistration.js";
import AnalyticsEvent from "../models/AnalyticsEvent.js";

// Only exact verified request identities may be erased. Shared tenant
// infrastructure and unrelated accounts are never deletion targets. This core
// operation deliberately leaves the request in review until remaining
// audit/provider/backup checks are complete.
export async function coreDeletionPlan(reference, expectedUserId, session) {
  const req = await AccountDeletionRequest.findOne({ reference, status: "in_review", userId: expectedUserId }).session(session || null).lean();
  if (!req || !req.reviewedBy) throw new Error("Reviewed request with matching user is required");
  const owner = await User.findOne({ _id: req.reviewedBy, role: "platform-owner", isActive: true }).session(session || null).lean();
  if (!owner) throw new Error("Active platform owner review required");
  const user = await User.findOne({ _id: req.userId }).session(session || null).lean();
  if (!user || user.role !== "user" || String(user.companyId || "") !== String(req.companyId || "")) throw new Error("Consumer account or tenant changed; manual review required");
  const id = user._id;
  const operations = [[CompanyMessage,{supportCustomer:id}], [Report, {user:id}], [Notification,{user:id}], [MobileSession,{userId:id}], [DevicePushRegistration,{userId:id}], [AnalyticsEvent,{user:id}]];
  const counts = {};
  for (const [model, filter] of operations) counts[model.modelName] = await model.countDocuments(filter).session(session || null);
  counts.referrals = await User.countDocuments({referredBy:id}).session(session || null);
  return {request:req, user, operations, counts};
}

export async function eraseCoreConsumerRecords(reference, expectedUserId, expectedCounts) {
  if (!mongoose.isValidObjectId(expectedUserId)) throw new Error("Exact consumer ID required");
  let counts;
  // Requires a Mongo replica set and preexisting collections/indexes. If
  // transactions aren't supported, this fails closed, not partially erasing.
  await mongoose.connection.transaction(async session => {
    const plan = await coreDeletionPlan(reference, expectedUserId, session);
    if (plan.user.isActive !== false) throw new Error("Freeze the verified consumer account and quiesce requests before erasing");
    for (const key of Object.keys(plan.counts)) if (plan.counts[key] !== expectedCounts?.[key]) throw new Error("Counts changed; review dry run again");
    // No user can continue authenticating after transaction commits. Revocation
    // of already-open sockets, caches and provider records is a separate
    // operational check before the overall request is marked fulfilled.
    for (const [model, filter] of plan.operations) await model.deleteMany(filter).session(session);
    await User.updateMany({referredBy:plan.user._id},{$unset:{referredBy:1,referralCodeUsed:1,referralCapturedAt:1}}).session(session);
    const removed = await User.deleteOne({_id:plan.user._id, role:"user", companyId:plan.request.companyId}).session(session);
    if (removed.deletedCount !== 1) throw new Error("Exact account removal failed");
    counts = plan.counts;
  });
  return counts;
}
