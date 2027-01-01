import crypto from "node:crypto";
import bcrypt from "bcryptjs";
import mongoose from "mongoose";
import User from "../models/UserModel.js";
import Report from "../models/Report.js";
import Notification from "../models/Notification.js";
import MobileSession from "../models/MobileSession.js";
import DevicePushRegistration from "../models/DevicePushRegistration.js";
import AnalyticsEvent from "../models/AnalyticsEvent.js";
import AccountDeletionRequest from "../models/AccountDeletionRequest.js";

// A fixed dummy hash ensures nonexistent identities still incur password work.
const dummyHash = bcrypt.hashSync("not-a-user-" + crypto.randomBytes(16).toString("hex"), 10);
let indexes;
const prepare = () => indexes ||= AccountDeletionRequest.createIndexes().catch(error => { indexes = undefined; throw error; });
const noStore = res => res.set("Cache-Control", "no-store");
const output = doc => ({ reference: doc.reference, status: doc.status, requestedAt: doc.createdAt });

export async function requestDeletion(req, res) {
  noStore(res);
  const email = typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : "";
  const password = req.body?.password;
  if (!email || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
      typeof password !== "string" || !password || Buffer.byteLength(password) > 72 || req.body?.confirm !== true) {
    return res.status(400).json({ message: "Enter your account details and confirm your request." });
  }
  // The public website sends no Bearer token. If one is attached, never allow
  // a request on behalf of an unrelated signed-in identity.
  const user = await User.findOne({ email }).select("_id email password companyId role").lean();
  const verified = await bcrypt.compare(password, user?.password || dummyHash);
  if (!user || !verified || user.role !== "user" || (req.user && String(req.user._id) !== String(user._id))) {
    return res.status(400).json({ message: "Unable to verify this consumer account. Check your details or reset your password." });
  }
  await prepare();
  let doc;
  try {
    doc = await AccountDeletionRequest.findOneAndUpdate({ userId: user._id }, {
      $setOnInsert: { userId: user._id, companyId: user.companyId || null, reference: crypto.randomUUID(), verifiedAt: new Date(), status: "pending" },
    }, { upsert: true, new: true, runValidators: true });
  } catch (error) {
    if (error.code !== 11000) throw error;
    doc = await AccountDeletionRequest.findOne({ userId: user._id });
    if (!doc) throw error;
  }
  return res.status(202).json({ success: true, ...output(doc) });
}

export async function listDeletionRequests(req, res) {
  noStore(res);
  if (req.user?.role !== "platform-owner") return res.status(403).json({ message: "Platform owner required." });
  const page = Math.max(1, Math.min(1000, Number.parseInt(req.query.page, 10) || 1));
  const rows = await AccountDeletionRequest.find().sort({ createdAt: 1, _id: 1 }).skip((page - 1) * 50).limit(50)
    .select("reference status createdAt verifiedAt reviewedAt userId companyId").lean();
  res.json({ requests: rows, page, hasMore: rows.length === 50 });
}

export async function reviewDeletionRequest(req, res) {
  noStore(res);
  if (req.user?.role !== "platform-owner") return res.status(403).json({ message: "Platform owner required." });
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ message: "Request not found." });
  const row = await AccountDeletionRequest.findOneAndUpdate({ _id: req.params.id, status: "pending" }, {
    $set: { status: "in_review", reviewedAt: new Date(), reviewedBy: req.user._id }
  }, { new: true });
  if (!row) return res.status(409).json({ message: "Request is unavailable or already under review." });
  res.json({ success: true, ...output(row) });
}

// A secret random receipt with no identity or contact fields lets former users
// check completion without recreating an account.
export async function deletionStatus(req,res) {
  noStore(res);
  const reference = req.body?.reference;
  if (typeof reference !== "string" || !/^[a-f0-9-]{36}$/i.test(reference)) return res.status(404).json({message:"Request unavailable"});
  const row = await AccountDeletionRequest.findOne({reference}).select("reference status createdAt completedAt").lean();
  if (!row) return res.status(404).json({message:"Request unavailable"});
  res.json({success:true,...output(row),completedAt:row.completedAt});
}

// Does not delete anything. It verifies direct data is gone and requires an
// explicit human attestation for the independently reviewed external scopes.
export async function completeDeletionRequest(req,res) {
  noStore(res);
  if (req.user?.role !== "platform-owner") return res.status(403).json({message:"Platform owner required"});
  if (!mongoose.isValidObjectId(req.params.id) || req.body?.confirmExternalReview !== true) return res.status(400).json({message:"Documented external data, audit and backup review required"});
  const row = await AccountDeletionRequest.findOne({_id:req.params.id,status:"in_review"});
  if (!row?.userId) return res.status(409).json({message:"Reviewed request unavailable"});
  const id = row.userId;
  const checks = await Promise.all([User.exists({_id:id}), User.exists({referredBy:id}), Report.exists({user:id}), Notification.exists({user:id}), MobileSession.exists({userId:id}), DevicePushRegistration.exists({userId:id}), AnalyticsEvent.exists({user:id})]);
  if (checks.some(Boolean)) return res.status(409).json({message:"Core account or linked data still exists; completion denied"});
  const completed = await AccountDeletionRequest.findOneAndUpdate({_id:row._id,status:"in_review",userId:id},{
    $set:{status:"completed",completedAt:new Date(),expiresAt:new Date(Date.now()+90*86400000)},
    $unset:{userId:1, companyId:1, reviewedBy:1}
  },{new:true});
  if(!completed)return res.status(409).json({message:"Request changed; refresh"});
  res.json({success:true,...output(completed),completedAt:completed.completedAt});
}
