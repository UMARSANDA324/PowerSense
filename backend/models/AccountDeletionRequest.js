import mongoose from "mongoose";

// One durable, identity-verified request per consumer. Never store passwords,
// email, phone, or a copy of the report in this register.
const schema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", unique: true, sparse: true },
  companyId: { type: mongoose.Schema.Types.ObjectId, ref: "Company", default: null },
  reference: { type: String, required: true, unique: true },
  status: { type: String, enum: ["pending", "in_review", "completed"], default: "pending", index: true },
  verifiedAt: { type: Date, required: true },
  reviewedAt: Date,
  completedAt: Date,
  expiresAt: Date,
  reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
}, { timestamps: true });
schema.index({ status: 1, createdAt: 1 });
schema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
export default mongoose.model("AccountDeletionRequest", schema);
