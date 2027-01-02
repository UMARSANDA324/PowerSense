import bcrypt from "bcryptjs";
import mongoose from "mongoose";
import Country from "../models/Location/Country.js";
import State from "../models/Location/State.js";
import LGA from "../models/Location/LGA.js";
import Ward from "../models/Location/Ward.js";
import Feeder from "../models/Location/Feeder.js";
import { applyReferralAttribution } from "../services/referralService.js";
import { generateReferralCodeForUser } from "../utils/referralCodeGenerator.js";
import User from "../models/UserModel.js";
import Company from "../models/Company.js";
import DevicePushRegistration from "../models/DevicePushRegistration.js";
import { createMobileSession, rotateMobileSession, revokeMobileSession, isDeviceId, hashSecret, prepareMobileAuthIndexes } from "../services/mobileSessions.js";

const invalid = res => res.status(401).json({ success: false, message: "Invalid credentials or session" });
const invalidInput = res => res.status(400).json({ success: false, message: "Invalid request" });
const cleanEmail = email => typeof email === "string" ? email.trim().toLowerCase() : "";
const userDto = async user => {
  const company = await Company.findById(user.companyId).select("name shortName code logo branding profile").lean();
  return { _id: user._id, fullName: user.fullName, email: user.email, role: user.role,
    companyId: user.companyId, company: company ? { _id: company._id, name: company.name,
    shortName: company.shortName, code: company.code, logo: company.logo || company.branding?.logo || company.profile?.logo || null } : null,
    state: user.state, lga: user.lga, ward: user.ward, feeder: user.feeder, notificationPreference: user.notificationPreference };
};

/** Consumer signup uses selected stable IDs, never a client-provided company or role. */
export async function registerMobile(req, res) {
  const { fullName, email: raw, password, phone, deviceId, countryId, stateId, lgaId, wardId, feederId, referralCode } = req.body || {};
  const email = cleanEmail(raw);
  const ids = [countryId, stateId, lgaId, wardId, feederId];
  if (typeof fullName !== "string" || !fullName.trim() || fullName.length > 160 || email.length > 254 ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || typeof password !== "string" || password.length < 8 ||
      Buffer.byteLength(password) > 72 || !isDeviceId(deviceId) || ids.some(x => typeof x !== "string" || !mongoose.Types.ObjectId.isValid(x)) ||
      (phone != null && (typeof phone !== "string" || phone.length > 40)) ||
      (referralCode != null && (typeof referralCode !== "string" || referralCode.length > 40)))
    return invalidInput(res);
  try {
    const active = { isActive: { $ne: false }, status: { $nin: ["inactive", "archived"] } };
    const [country, state, lga, ward, feeder] = await Promise.all([
      Country.findOne({ _id: countryId, ...active }).lean(),
      State.findOne({ _id: stateId, country: countryId, ...active }).lean(),
      LGA.findOne({ _id: lgaId, state: stateId, ...active }).lean(),
      Ward.findOne({ _id: wardId, lga: lgaId, state: stateId, ...active }).lean(),
      Feeder.findOne({ _id: feederId, ...active, $or: [{ wards: wardId },{ wardIds: wardId },{ ward: wardId },{ communityIds: wardId }] }).lean()
    ]);
    if (!country || !state || !lga || !ward || !feeder || !feeder.companyId ||
        String(lga.companyId) !== String(feeder.companyId) || String(ward.companyId) !== String(feeder.companyId))
      return res.status(400).json({ success: false, message: "Choose a verified area and feeder." });
    const company = await Company.findById(feeder.companyId).select("status coverageStates").lean();
    if (!company || company.status !== "active") return res.status(400).json({ success:false, message:"Service is not available for that area." });
    if (Array.isArray(company.coverageStates) && company.coverageStates.length &&
      !company.coverageStates.some(item => String(item?._id||item)===String(state._id) || String(item?.name||item).toLowerCase()===state.name.toLowerCase()))
      return res.status(400).json({ success:false, message:"Service is not available for that area." });
    if (await User.exists({ email })) return res.status(409).json({ success:false, message:"Unable to register account with these details." });
    await prepareMobileAuthIndexes();
    const user = await User.create({ fullName: fullName.trim(), email, password, phone: phone?.trim(),
       role: "user", companyId: feeder.companyId, country: country.name, state: state.name, lga: lga.name, ward: ward.name, feeder: feeder.name });
    // Optional existing referral attribution remains server-side.
    if (referralCode) await applyReferralAttribution(user, referralCode).catch(()=>{});
    await generateReferralCodeForUser(user._id).catch(()=>{});
    const session = await createMobileSession(user, deviceId);
    if (!session) return res.status(503).json({ success:false, message:"Account created; please sign in." });
    return res.status(201).json({ success:true, user: await userDto(user), ...session });
  } catch (err) {
    if (err.code === 11000) return res.status(409).json({ success:false, message:"Unable to register account with these details." });
    console.error("Mobile registration failed:", err.name);
    return res.status(500).json({ success:false, message:"Unable to register account." });
  }
}
// Existing web login remains compatible. Mobile is an additive consumer-only contract.
export async function loginMobile(req, res) {
  const { email: raw, password, deviceId } = req.body || {};
  const email = cleanEmail(raw);
  if (!email || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || typeof password !== "string" ||
    Buffer.byteLength(password) > 72 || !password || !isDeviceId(deviceId)) return invalidInput(res);
  try {
    const user = await User.findOne({ email }).select("+password");
    // Run a bcrypt comparison even for a missing user so basic timing does not identify accounts.
    const digest = user?.password || "$2b$10$7QhCZtl3VgcmRx5EKzTHGOd8tjqCFFvcqmfWdTXZj8vFH9gmFjXxO";
    const matches = await bcrypt.compare(password, digest).catch(() => false);
    if (!user || !matches) return invalid(res);
    const session = await createMobileSession(user, deviceId, req.path.endsWith("/staff-login")?"communication":"consumer");
    if (!session) return invalid(res);
    return res.json({ success: true, user: await userDto(user), ...session });
  } catch (err) {
    console.error("Mobile login failed:", err.name);
    return res.status(500).json({ success: false, message: "Unable to sign in" });
  }
}
export async function refreshMobile(req, res) {
  try {
    const { refreshToken, deviceId } = req.body || {};
    const session = await rotateMobileSession(refreshToken, deviceId);
    if (!session) return invalid(res);
    return res.json({ success: true, ...session });
  } catch (err) {
    console.error("Mobile refresh failed:", err.name);
    return res.status(500).json({ success: false, message: "Unable to refresh session" });
  }
}
export async function logoutMobile(req, res) {
  if (!req.auth?.mobile) return invalid(res);
  try {
    await revokeMobileSession(req.auth.sessionId, req.user._id);
    req.io?.to?.("mobile_session_" + req.auth.sessionId)?.disconnectSockets?.(true);
    return res.json({ success: true });
  } catch (err) {
    console.error("Mobile logout failed:", err.name);
    return res.status(500).json({ success: false, message: "Unable to sign out" });
  }
}

export async function registerMobilePush(req, res) {
  if (!req.auth?.mobile) return invalid(res);
  const { token, platform, consent } = req.body || {};
  if (consent !== true || typeof token !== "string" || token.length < 16 || token.length > 4096 ||
    /\s/.test(token) || /^ExponentPushToken\[|^ExpoPushToken\[/.test(token) || !["android","ios"].includes(platform)) return invalidInput(res);
  try {
    await prepareMobileAuthIndexes();
    const tokenHash = hashSecret(token);
    // An app installation belongs to exactly one session. A duplicate token registered
    // under a different installation is rejected; never silently deliver to both users.
    await DevicePushRegistration.findOneAndUpdate({ deviceId: req.auth.deviceId },
      { $set: { deviceId: req.auth.deviceId, userId: req.user._id, companyId: req.user.companyId,
        sessionId: req.auth.sessionId, token, tokenHash, platform, provider: "fcm", expiresAt: req.auth.sessionExpiresAt } },
      { upsert: true, new: true, runValidators: true });
    return res.json({ success: true });
  } catch (err) {
    if (err.code === 11000) return res.status(409).json({ success: false, message: "Device token already registered to another installation" });
    return res.status(500).json({ success: false, message: "Unable to register notification device" });
  }
}
export async function unregisterMobilePush(req, res) {
  if (!req.auth?.mobile) return invalid(res);
  try {
    await DevicePushRegistration.deleteOne({ deviceId: req.auth.deviceId, sessionId: req.auth.sessionId, userId: req.user._id });
    return res.json({ success: true });
  } catch (err) {
    return res.status(500).json({ success: false, message: "Unable to unregister notification device" });
  }
}
