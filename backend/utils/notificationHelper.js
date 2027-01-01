import Notification from "../models/Notification.js";
import User from "../models/UserModel.js";
import sendEmail from "./sendEmail.js";
import DevicePushRegistration from "../models/DevicePushRegistration.js";
import MobileSession from "../models/MobileSession.js";
import { hashSecret } from "../services/mobileSessions.js";
import { sendPushNotification } from "./pushNotificationHelper.js";
import Feeder from "../models/Location/Feeder.js";
import Ward from "../models/Location/Ward.js";
import LGA from "../models/Location/LGA.js";
import State from "../models/Location/State.js";
import mongoose from "mongoose";
import { publishPlatformEvent } from "../services/platformEventDispatcher.js";
import cacheService, { buildTenantKey } from "../services/cacheService.js";

/**
 * Helper to check if a string is a valid MongoDB ObjectId
 */
const isValidObjectId = (id) => mongoose.Types.ObjectId.isValid(id);

/**
 * Sends a notification to multiple users based on their preferences
 * @param {Object} options - Notification options
 * @param {Array} options.userIds - IDs of users to notify
 * @param {String} options.title - Notification title
 * @param {String} options.message - Notification message
 * @param {Object} options.io - Socket.io instance
 * @param {Object} options.sender - Sender ID
 * @param {Object} options.targetArea - Target area details (state, lga, ward, feeder)
 * @param {Boolean} options.isCustom - Whether it's a custom message
 */
export const sendBulkNotifications = async ({
    userIds,
    title,
    message,
    adminTitle,
    adminMessage,
    io,
    sender,
    targetArea,
    isCustom = false
}) => {
    try {
        const users = await User.find({ _id: { $in: userIds } }).select(
            "_id role notificationPreference email phone deviceTokens companyId authVersion isActive"
        );

        const notificationPromises = users.map(async (user) => {
            let preference = user.notificationPreference || "in-app";

            // Map old preferences to new supported ones to avoid ValidationErrors
            if (preference === "phone") preference = "in-app";
            if (preference === "sms") preference = "push";

            if (preference === "off") return null;

            const isAdmin = user.role === "admin" || user.role === "super-admin";
            const userTitle = isAdmin && adminTitle ? adminTitle : title;
            const userMessage = isAdmin && adminMessage ? adminMessage : message;

            // Format message if it's a custom admin message
            const formattedMessage = isCustom 
                ? `Litha Notification:\nWe would like to inform you that:\n${userMessage}`
                : userMessage;

            const effectiveCompanyId = user.companyId || targetArea?.companyId || sender?.companyId;

            // Create notification record in database with resolved tenant context
            const notification = await Notification.create({
                user: user._id,
                title: userTitle,
                message: formattedMessage,
                method: preference,
                sender,
                companyId: effectiveCompanyId,
                targetArea,
                isCustom
            });

            publishPlatformEvent({
                type: "notification.created",
                companyId: notification.companyId,
                data: { notification: { _id: notification._id, title: notification.title, method: notification.method } }
            });

            // Invalidate user-scoped notification Redis cache
            const notifTenant = effectiveCompanyId ? effectiveCompanyId.toString() : "unscoped";
            cacheService.delByPattern(buildTenantKey(notifTenant, "notifications", user._id.toString(), "*")).catch(() => {});

            // Handle real-time delivery via Socket.io
            if (io && (preference === "in-app" || preference === "email" || preference === "push")) {
                // We emit to user-specific room
                io.to(`user_${user._id}`).emit("newNotification", notification.toObject());
            }

            // Handle Email delivery
            if (preference === "email" && user.email) {
                try {
                    await sendEmail({
                        email: user.email,
                        subject: userTitle,
                        message: formattedMessage
                    });
                } catch (err) {
                    console.error(`Failed to send email to ${user.email}:`, err);
                }
            }

            // Web FCM remains backward compatible. Native notifications are bound to
            // currently authorized sessions and carry only a neutral inbox hint.
            if (preference === "push" && user.isActive !== false) {
                try {
                    const native = await DevicePushRegistration.find({ userId: user._id, companyId: user.companyId }).select("+token").lean();
                    const sessions = await MobileSession.find({ userId: user._id, sessionId: { $in: native.map(x => x.sessionId) },
                        authVersion: Number(user.authVersion || 0), revokedAt: null, expiresAt: { $gt: new Date() } }).select("sessionId").lean();
                    const active = new Set(sessions.map(x => x.sessionId));
                    const eligible = native.filter(x => active.has(x.sessionId));
                    const webTokens = (user.deviceTokens || []).filter(x => x.deviceType !== "mobile" && x.token).map(x => x.token);
                    // A token registered through the native API must never also be used as a legacy web token.
                    const nativeOwned = await DevicePushRegistration.find({ tokenHash: { $in: webTokens.map(hashSecret) } }).select("tokenHash").lean();
                    const nativeHashes = new Set(nativeOwned.map(x => x.tokenHash));
                    const web = webTokens.filter(token => !nativeHashes.has(hashSecret(token)));
                    const data = { notificationId: notification._id.toString(), type: isCustom ? "announcement" : "system" };
                    if (web.length) {
                        const response = await sendPushNotification(web, { title: userTitle, body: formattedMessage, data });
                        if (response?.invalidTokens?.length) await User.updateOne({ _id: user._id },
                            { $pull: { deviceTokens: { token: { $in: response.invalidTokens } } } });
                    }
                    if (eligible.length) {
                        const response = await sendPushNotification(eligible.map(x => x.token), {
                            title: "Nikola update", body: "Open Nikola to view the latest update.", data
                        });
                        if (response?.invalidTokens?.length) await DevicePushRegistration.deleteMany({
                            userId: user._id, sessionId: { $in: eligible.map(x => x.sessionId) },
                            tokenHash: { $in: response.invalidTokens.map(hashSecret) }
                        });
                    }
                } catch (err) {
                    console.error("Push delivery failed:", err.name);
                }
            }

            return notification;
        });

        return await Promise.all(notificationPromises);
    } catch (error) {
        console.error("Error in sendBulkNotifications:", error);
        throw error;
    }
};

/**
 * Sends a notification to all users in a specific area
 */
export const notifyArea = async ({
    state,
    lga,
    ward,
    feeder,
    title,
    message,
    adminTitle,
    adminMessage,
    io,
    sender,
    companyId,
    isCustom = false
}) => {
    try {
        const query = {};
        let effectiveCompanyId = companyId || null;
        let resolvedFeederDoc = null;
        let resolvedFeederName = null;
        
        // Resolve names if IDs are provided, as User model stores location names as strings
        if (state) {
            if (isValidObjectId(state)) {
                const stateDoc = await State.findById(state);
                if (stateDoc) query.state = stateDoc.name;
            } else {
                query.state = state;
            }
        }
        
        if (lga) {
            if (isValidObjectId(lga)) {
                const lgaDoc = await LGA.findById(lga);
                if (lgaDoc) query.lga = lgaDoc.name;
            } else {
                query.lga = lga;
            }
        }
        
        if (ward) {
            if (isValidObjectId(ward)) {
                const wardDoc = await Ward.findById(ward);
                if (wardDoc) query.ward = wardDoc.name;
            } else {
                query.ward = ward;
            }
        }
        
        if (feeder) {
            if (isValidObjectId(feeder)) {
                resolvedFeederDoc = await Feeder.findById(feeder).select("_id name companyId").lean();
                if (resolvedFeederDoc) {
                    resolvedFeederName = resolvedFeederDoc.name;
                    if (!effectiveCompanyId && resolvedFeederDoc.companyId) {
                        effectiveCompanyId = resolvedFeederDoc.companyId;
                    }
                }
            } else {
                resolvedFeederName = String(feeder).trim();
                const feederFilter = { name: { $regex: new RegExp(`^${resolvedFeederName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i") } };
                if (effectiveCompanyId) feederFilter.companyId = effectiveCompanyId;
                resolvedFeederDoc = await Feeder.findOne(feederFilter).select("_id name companyId").lean();
                if (resolvedFeederDoc) {
                    resolvedFeederName = resolvedFeederDoc.name;
                    if (!effectiveCompanyId && resolvedFeederDoc.companyId) {
                        effectiveCompanyId = resolvedFeederDoc.companyId;
                    }
                }
            }
        }

        // Enforce strict tenant isolation when companyId is known
        if (effectiveCompanyId) {
            query.companyId = effectiveCompanyId;
        }

        // Strict feeder-scoped recipient matching:
        // - Regular users match by their registered feeder name (or assignedFeeders)
        // - Admins / regional-admins match ONLY by their currently assignedFeeders
        // - Super-admins within the same company receive company feeder updates
        if (resolvedFeederName || resolvedFeederDoc) {
            const feederRegex = resolvedFeederName
                ? new RegExp(`^${resolvedFeederName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i")
                : null;

            const orBranches = [];
            if (feederRegex) {
                orBranches.push({ role: "user", feeder: feederRegex });
            }
            if (resolvedFeederDoc?._id) {
                orBranches.push({
                    role: { $in: ["admin", "regional-admin"] },
                    assignedFeeders: resolvedFeederDoc._id
                });
            }
            if (effectiveCompanyId) {
                orBranches.push({
                    role: { $in: ["super-admin", "company-super-admin"] },
                    companyId: effectiveCompanyId
                });
            }
            if (orBranches.length > 0) {
                query.$or = orBranches;
            }
        }

        const users = await User.find(query).select("_id notificationPreference email phone deviceTokens companyId");
        const userIds = users.map(u => u._id);

        if (userIds.length === 0) return [];

        return await sendBulkNotifications({
            userIds,
            title,
            message,
            adminTitle,
            adminMessage,
            io,
            sender,
            targetArea: { 
                state: query.state || state, 
                lga: query.lga || lga, 
                ward: query.ward || ward, 
                feeder: resolvedFeederName || feeder,
                companyId: effectiveCompanyId
            },
            isCustom
        });
    } catch (error) {
        console.error("Error in notifyArea:", error);
        throw error;
    }
};
