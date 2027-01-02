import mongoose from "mongoose";
const schema = new mongoose.Schema({
  sessionId: { type: String, required: true, unique: true },
  userId: { type: mongoose.Schema.Types.ObjectId, required: true, ref: "User", index: true },
  deviceId: { type: String, required: true, unique: true },
  scope: {type:String,enum:["consumer","communication"],default:"consumer"},
  authVersion: { type: Number, required: true },
  refreshHash: { type: String, required: true, select: false },
  usedRefreshHashes: { type: [String], default: [], select: false },
  expiresAt: { type: Date, required: true },
  revokedAt: { type: Date, default: null },
}, { timestamps: true });

schema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
export default mongoose.model("MobileSession", schema);
