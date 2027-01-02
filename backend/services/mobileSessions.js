import crypto from "node:crypto";
import jwt from "jsonwebtoken";
import mongoose from "mongoose";
import User from "../models/UserModel.js";
import Company from "../models/Company.js";
import MobileSession from "../models/MobileSession.js";
import DevicePushRegistration from "../models/DevicePushRegistration.js";

let indexPromise;
export function prepareMobileAuthIndexes() {
  if (!indexPromise) indexPromise = Promise.all([MobileSession.createIndexes(), DevicePushRegistration.createIndexes()]).catch(error => {
    indexPromise = undefined;
    throw error;
  });
  return indexPromise;
}

export const MOBILE_AUDIENCE = "nikola-mobile";
const ACCESS_SECONDS = 15 * 60;
const REFRESH_MS = 30 * 86400 * 1000;
export const isDeviceId = value => typeof value === "string" && /^[A-Za-z0-9_-]{32,128}$/.test(value);
export const hashSecret = value => crypto.createHash("sha256").update(value).digest("hex");
const version = user => Number(user.authVersion || 0);
const safeId = value => mongoose.Types.ObjectId.isValid(String(value || ""));
const newRefresh = sessionId => sessionId + "." + crypto.randomBytes(32).toString("base64url");
const parseRefresh = token => typeof token === "string" && /^[a-f0-9]{32}\.[A-Za-z0-9_-]{43}$/.test(token) ? token.split(".")[0] : null;

export function mobileAccessToken(user, sessionId) {
  return jwt.sign({ id: String(user._id), sid: sessionId, ver: version(user), typ: "access" },
    process.env.JWT_SECRET, { algorithm: "HS256", audience: MOBILE_AUDIENCE, expiresIn: ACCESS_SECONDS });
}
function credentials(user, session, refreshToken) {
  return { accessToken: mobileAccessToken(user, session.sessionId), refreshToken, tokenType: "Bearer", expiresIn: ACCESS_SECONDS };
}
export async function mobileUserAllowed(user) {
  if (!user || !user.isActive || user.role !== "user" || !safeId(user.companyId)) return false;
  const company = await Company.findById(user.companyId).select("status").lean();
  return Boolean(company && company.status === "active");
}
export async function staffMobileAllowed(user) {
  if (!user?.isActive || !["platform-owner","admin","regional-admin","super-admin","company-super-admin"].includes(user.role)) return false;
  if(user.role==="platform-owner") return true;
  return safeId(user.companyId) && (await Company.findById(user.companyId).select("status").lean())?.status==="active";
}
const sessionAllowed=(user,scope)=>scope==="communication"?staffMobileAllowed(user):mobileUserAllowed(user);
export async function createMobileSession(user, deviceId, scope="consumer") {
  if (!isDeviceId(deviceId) || !await sessionAllowed(user,scope)) return null;
  await prepareMobileAuthIndexes();
  const sessionId = crypto.randomBytes(16).toString("hex");
  const token = newRefresh(sessionId);
  const session = await MobileSession.findOneAndUpdate({ deviceId }, {
    $set: { sessionId, userId: user._id, deviceId, scope, authVersion: version(user), refreshHash: hashSecret(token),
      usedRefreshHashes: [], expiresAt: new Date(Date.now() + REFRESH_MS), revokedAt: null }
  }, { upsert: true, new: true, runValidators: true });
  // Old installed notification owner is no longer eligible following login, even without explicit logout.
  await DevicePushRegistration.deleteMany({ deviceId, sessionId: { $ne: sessionId } });
  return credentials(user, session, token);
}

export async function rotateMobileSession(refreshToken, deviceId) {
  const sid = parseRefresh(refreshToken);
  if (!sid || !isDeviceId(deviceId)) return null;
  const presentedHash = hashSecret(refreshToken);
  const session = await MobileSession.findOne({ sessionId: sid, deviceId, revokedAt: null, expiresAt: { $gt: new Date() } })
    .select("+refreshHash +usedRefreshHashes");
  if (!session) return null;
  // Only invalidate on a proven replay of a previously consumed token, not arbitrary guesses.
  if (session.refreshHash !== presentedHash) {
    if ((session.usedRefreshHashes || []).includes(presentedHash)) await revokeMobileSession(sid, session.userId);
    return null;
  }
  const user = await User.findById(session.userId).select("-password");
  if (!await sessionAllowed(user,session.scope) || session.authVersion !== version(user)) {
    await revokeMobileSession(sid, session.userId);
    return null;
  }
  const replacement = newRefresh(sid);
  const updated = await MobileSession.findOneAndUpdate(
    { sessionId: sid, deviceId, refreshHash: presentedHash, revokedAt: null, expiresAt: { $gt: new Date() } },
    { $set: { refreshHash: hashSecret(replacement) }, $push: { usedRefreshHashes: { $each: [presentedHash], $slice: -128 } } },
    { new: true }
  );
  if (!updated) {
    // A competing refresh consumed the exact same token. Treat it as replay.
    const current = await MobileSession.findOne({ sessionId: sid, deviceId }).select("+usedRefreshHashes");
    if (current?.usedRefreshHashes?.includes(presentedHash)) await revokeMobileSession(sid, current.userId);
    return null;
  }
  return credentials(user, updated, replacement);
}

export async function revokeMobileSession(sessionId, userId) {
  await MobileSession.updateOne({ sessionId, userId, revokedAt: null }, { $set: { revokedAt: new Date() } });
  await DevicePushRegistration.deleteMany({ sessionId, userId });
}

export async function revokeUserMobileSessions(userId) {
  await MobileSession.updateMany({ userId, revokedAt: null }, { $set: { revokedAt: new Date() } });
  await DevicePushRegistration.deleteMany({ userId });
}

/** Authenticated web and mobile tokens. Legacy tokens continue working at authVersion 0
 * until login/password migration; a password reset invalidates all old versions. */
export async function authenticateAccessToken(token) {
  if (typeof token !== "string" || !token) return null;
  const claims = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ["HS256"] });
  if (!safeId(claims.id) || !Number.isFinite(claims.exp) || (claims.aud && claims.aud !== MOBILE_AUDIENCE)) return null;
  const user = await User.findById(claims.id).select("-password");
  if (!user || user.isActive === false || Number(claims.ver || 0) !== version(user)) return null;
  if (claims.aud === MOBILE_AUDIENCE) {
    if (claims.typ !== "access" || typeof claims.sid !== "string") return null;
    const session = await MobileSession.findOne({ sessionId: claims.sid, userId: user._id,
      authVersion: version(user), revokedAt: null, expiresAt: { $gt: new Date() } }).lean();
    if (!session || !await sessionAllowed(user,session.scope)) return null;
    return { user, mobile: true, mobileScope:session.scope||"consumer", sessionId: session.sessionId, deviceId: session.deviceId, sessionExpiresAt: session.expiresAt, expiresAt: claims.exp * 1000 };
  }
  return { user, mobile: false, expiresAt: claims.exp * 1000 };
}
