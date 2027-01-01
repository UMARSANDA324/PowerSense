import mongoose from "mongoose";
const schema = new mongoose.Schema({
  deviceId: { type: String, required: true, unique: true },
  userId: { type: mongoose.Schema.Types.ObjectId, required: true, ref: "User", index: true },
  companyId: { type: mongoose.Schema.Types.ObjectId, required: true, ref: "Company" },
  sessionId: { type: String, required: true, index: true },
  token: { type: String, required: true, select: false },
  tokenHash: { type: String, required: true, unique: true },
  platform: { type: String, enum: ["android", "ios"], required: true },
  provider: { type: String, enum: ["fcm"], default: "fcm" },
  expiresAt: { type: Date, required: true },
}, { timestamps: true });
schema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
export default mongoose.model("DevicePushRegistration", schema);
