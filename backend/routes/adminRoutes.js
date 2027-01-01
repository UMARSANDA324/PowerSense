import cacheService, { buildTenantKey, invalidateTenantPowerAndAdminCaches } from "../services/cacheService.js";

import express from "express";
import mongoose from "mongoose";
import {
    adminTest,
    createAdmin,
    getSystemStats,
    getAllUsers,
    updateUser,
    deleteUser,
    getAllAdmins,
    getAllFeeders,
    assignFeedersToAdmin,
    getProfile,
    promoteUserToAdmin,
    getInjectionSubstations
} from "../controllers/adminController.js";
import { protect } from "../middleware/authMiddleware.js";
import { authorize } from "../middleware/rolemiddleware.js";
import { authorizeEnhanced } from "../middleware/identityMiddleware.js";
import PowerStatus from "../models/PowerStatus.js";
import { hasFeederAccess } from "../utils/feederAccess.js";
import Feeder from "../models/Location/Feeder.js";
import { notifyArea } from "../utils/notificationHelper.js";
import PowerLog from "../models/PowerLog.js";
import Reminder from "../models/Reminder.js";
import { clearAnalyticsCache } from "../services/aiService.js";

const router = express.Router();

// All admin routes are protected
router.use(protect);

// Use enhanced authorize middleware for better role support (backward compatible)
router.get("/test", authorizeEnhanced("super-admin", "admin", "company-super-admin", "regional-admin"), adminTest);
router.get("/profile", getProfile);
router.get("/injection-substations", authorizeEnhanced("super-admin", "admin", "company-super-admin", "regional-admin"), getInjectionSubstations);
router.get("/stats", authorizeEnhanced("super-admin", "admin", "company-super-admin", "regional-admin"), getSystemStats);
router.get("/users", authorizeEnhanced("super-admin", "admin", "company-super-admin", "regional-admin"), getAllUsers);
router.get("/admins", authorizeEnhanced("super-admin", "company-super-admin"), getAllAdmins);
router.get("/all-feeders", authorizeEnhanced("super-admin", "admin", "company-super-admin", "regional-admin"), getAllFeeders);
router.put("/users/:id", authorizeEnhanced("super-admin", "company-super-admin"), updateUser);
router.put("/assign-feeders/:id", authorizeEnhanced("super-admin", "company-super-admin"), assignFeedersToAdmin);
router.put("/promote-to-admin/:id", authorizeEnhanced("super-admin", "company-super-admin"), promoteUserToAdmin);
router.delete("/users/:id", authorizeEnhanced("super-admin", "company-super-admin"), deleteUser);
router.post("/create-admin", authorizeEnhanced("super-admin", "company-super-admin"), createAdmin);

// Route for Admin Dashboard to toggle power status for one or more feeders
router.post("/power-status", authorizeEnhanced("super-admin", "admin", "company-super-admin", "regional-admin"), async (req, res) => {
    const {
        status,
        isActive: legacyIsActive,
        estimatedNextOutage,
        expectedOutageTime,
        expectedRestoreTime,
        maintenanceStart,
        maintenanceEnd,
        reason,
        maintenanceReason,
        feederId,
        feederIds
    } = req.body;

    const parseDate = (value) => {
        if (!value) return null;
        const date = new Date(value);
        return isNaN(date.getTime()) ? null : date;
    };

    // Determine the status. Priority: status > legacyIsActive
    let finalStatus = status;
    if (!finalStatus && legacyIsActive !== undefined) {
        finalStatus = legacyIsActive ? "on" : "off";
    }

    if (!finalStatus) {
        return res.status(400).json({ message: "Status is required (on, off, or maintenance)" });
    }

    const isActive = finalStatus === "on";
    const parsedOutageTime = parseDate(expectedOutageTime || estimatedNextOutage);
    const parsedRestoreTime = parseDate(expectedRestoreTime || estimatedNextOutage);
    const parsedMaintenanceStart = parseDate(maintenanceStart);
    const parsedMaintenanceEnd = parseDate(maintenanceEnd);
    const scheduleReason = reason || maintenanceReason || "";

    // Server-side reason validation — required for all power operations
    if (!scheduleReason.trim()) {
        return res.status(400).json({ success: false, message: "A reason is required for this power operation." });
    }
    if (scheduleReason.trim().length > 500) {
        return res.status(400).json({ success: false, message: "Reason must not exceed 500 characters." });
    }

    if ((finalStatus === "off" || finalStatus === "maintenance") && !parsedRestoreTime) {
        return res.status(400).json({ message: "Expected restoration or completion time is required for outages and maintenance." });
    }

    const targetFeederIds = feederIds || (feederId ? [feederId] : []);
    if (targetFeederIds.length === 0) {
        return res.status(400).json({ message: "At least one Feeder ID is required" });
    }

    if (targetFeederIds.length > 5) {
        return res.status(400).json({ message: "Cannot control more than 5 feeders at once" });
    }

    try {
        const results = [];

        for (const id of targetFeederIds) {
            const isAuthorized = await hasFeederAccess(req.user, id);
            if (!isAuthorized) {
                results.push({ feederId: id, success: false, message: "Not authorized to modify this feeder" });
                continue;
            }

            const feeder = await Feeder.findById(id);
            if (!feeder) {
                results.push({ feederId: id, success: false, message: "Feeder not found" });
                continue;
            }

            // Security: Enforce tenant isolation between Admin and Feeder
            if (req.user.role !== "platform-owner" && req.user.companyId && feeder.companyId) {
                if (req.user.companyId.toString() !== feeder.companyId.toString()) {
                    results.push({ feederId: id, success: false, message: "Access denied: feeder belongs to another company" });
                    continue;
                }
            }

            // Resolve companyId for PowerStatus document:
            // Priority: authenticated user's companyId -> feeder's companyId -> runtime context
            const resolvedCompanyId = req.user.companyId || feeder.companyId || req.runtimeContext?.companyId;
            if (!resolvedCompanyId) {
                results.push({ feederId: id, success: false, message: "Cannot determine company context for feeder" });
                continue;
            }

            // --- 1. PRIMARY OPERATION: Persist PowerStatus ---
            let statusDoc = await PowerStatus.findOne({ feeder: id });
            const previousStatus = statusDoc ? statusDoc.status : null;
            if (!statusDoc) {
                statusDoc = new PowerStatus({
                    status: finalStatus,
                    isActive,
                    feeder: id,
                    companyId: resolvedCompanyId,
                    updatedBy: req.user._id,
                    reason: scheduleReason,
                    expectedOutageTime: parsedOutageTime,
                    expectedRestoreTime: parsedRestoreTime,
                    maintenanceStart: parsedMaintenanceStart || (finalStatus === "maintenance" ? new Date() : null),
                    maintenanceEnd: parsedMaintenanceEnd || (finalStatus === "maintenance" ? parsedRestoreTime : null),
                    estimatedNextOutage: parsedRestoreTime || parsedOutageTime || null,
                    maintenanceReason: scheduleReason
                });
            } else {
                statusDoc.status = finalStatus;
                statusDoc.isActive = isActive;
                statusDoc.companyId = resolvedCompanyId || statusDoc.companyId || feeder.companyId;
                statusDoc.reason = scheduleReason;
                statusDoc.expectedOutageTime = parsedOutageTime;
                statusDoc.expectedRestoreTime = parsedRestoreTime;
                statusDoc.maintenanceStart = parsedMaintenanceStart || (finalStatus === "maintenance" ? statusDoc.maintenanceStart || new Date() : null);
                statusDoc.maintenanceEnd = parsedMaintenanceEnd || (finalStatus === "maintenance" ? parsedRestoreTime : null);
                statusDoc.estimatedNextOutage = parsedRestoreTime || parsedOutageTime || null;
                statusDoc.maintenanceReason = scheduleReason;
                statusDoc.lastUpdated = Date.now();
                statusDoc.updatedBy = req.user._id;
            }

            try {
                await statusDoc.save();
            } catch (saveError) {
                console.error(`[Admin] Failed to persist PowerStatus for feeder ${id}:`, saveError);
                results.push({ feederId: id, success: false, message: "Failed to persist power status: " + saveError.message });
                continue;
            }

            // Primary database update succeeded for this feeder
            results.push({ feederId: id, success: true, status: finalStatus });

            // --- 2. SECONDARY OPERATION: Reminders (Isolated) ---
            try {
                await Reminder.updateMany(
                    { feeder: id, companyId: resolvedCompanyId, isSent: false, isCancelled: false },
                    { isCancelled: true }
                );

                const remindersToCreate = [];

                // Schedule power off reminder if expectedOutageTime exists (10 mins before)
                if (parsedOutageTime) {
                    const reminderTime = new Date(parsedOutageTime.getTime() - 10 * 60 * 1000);
                    if (reminderTime > new Date()) {
                        remindersToCreate.push({
                            feeder: id,
                            feederName: feeder.name,
                            reminderType: "power_off",
                            scheduledTime: reminderTime,
                            reason: scheduleReason,
                            companyId: resolvedCompanyId
                        });
                    }
                }

                // Schedule power on reminder if expectedRestoreTime exists (10 mins before)
                if (parsedRestoreTime) {
                    const reminderTime = new Date(parsedRestoreTime.getTime() - 10 * 60 * 1000);
                    if (reminderTime > new Date()) {
                        remindersToCreate.push({
                            feeder: id,
                            feederName: feeder.name,
                            reminderType: "power_on",
                            scheduledTime: reminderTime,
                            reason: scheduleReason,
                            companyId: resolvedCompanyId
                        });
                    }
                }

                // Schedule maintenance start/end reminders if applicable
                if (finalStatus === "maintenance") {
                    if (parsedMaintenanceStart) {
                        const startReminderTime = new Date(parsedMaintenanceStart.getTime() - 10 * 60 * 1000);
                        if (startReminderTime > new Date()) {
                            remindersToCreate.push({
                                feeder: id,
                                feederName: feeder.name,
                                reminderType: "maintenance_start",
                                scheduledTime: startReminderTime,
                                reason: scheduleReason,
                                companyId: resolvedCompanyId
                            });
                        }
                    }
                    if (parsedMaintenanceEnd) {
                        const endReminderTime = new Date(parsedMaintenanceEnd.getTime() - 10 * 60 * 1000);
                        if (endReminderTime > new Date()) {
                            remindersToCreate.push({
                                feeder: id,
                                feederName: feeder.name,
                                reminderType: "maintenance_end",
                                scheduledTime: endReminderTime,
                                reason: scheduleReason,
                                companyId: resolvedCompanyId
                            });
                        }
                    }
                }

                if (remindersToCreate.length > 0) {
                    await Reminder.insertMany(remindersToCreate);
                    console.log(`[Admin] Scheduled ${remindersToCreate.length} reminder(s) for feeder ${feeder.name}`);
                }
            } catch (reminderError) {
                console.warn(`[Admin] Reminder scheduling non-critical warning for feeder ${feeder.name}:`, reminderError.message);
            }

            // --- 3. SECONDARY OPERATION: PowerLog Audit Trail (Isolated) ---
            try {
                let eventType = null;
                if (finalStatus === "on") {
                    eventType = "power_restored";
                } else if (finalStatus === "off") {
                    eventType = "power_outage";
                } else if (finalStatus === "maintenance") {
                    if (scheduleReason && (scheduleReason.toLowerCase().includes("emergency") || scheduleReason.toLowerCase().includes("urgent"))) {
                        eventType = "emergency_maintenance";
                    } else {
                        eventType = "scheduled_maintenance";
                    }
                }

                const log = new PowerLog({
                    feeder: id,
                    feederName: feeder.name,
                    status: finalStatus,
                    previousStatus,
                    eventType,
                    reason: scheduleReason,
                    expectedRestoreTime: parsedRestoreTime,
                    maintenanceStart: parsedMaintenanceStart || (finalStatus === "maintenance" ? new Date() : null),
                    maintenanceEnd: parsedMaintenanceEnd || (finalStatus === "maintenance" ? parsedRestoreTime : null),
                    updatedBy: req.user._id,
                    companyId: resolvedCompanyId,
                    timestamp: new Date()
                });
                await log.save();
            } catch (logError) {
                console.warn(`[Admin] PowerLog audit creation non-critical warning for feeder ${feeder.name}:`, logError.message);
            }

            // --- 4. SECONDARY OPERATION: Real-time Socket Emission (Isolated) ---
            try {
                if (req.io) {
                    const powerStatusPayload = {
                        feederId: id,
                        feederName: feeder.name,
                        status: finalStatus,
                        isActive,
                        expectedOutageTime: statusDoc.expectedOutageTime,
                        expectedRestoreTime: statusDoc.expectedRestoreTime,
                        maintenanceStart: statusDoc.maintenanceStart,
                        maintenanceEnd: statusDoc.maintenanceEnd,
                        reason: statusDoc.reason,
                        updatedBy: { _id: req.user._id, fullName: req.user.fullName },
                        lastUpdated: statusDoc.lastUpdated ? new Date(statusDoc.lastUpdated).toISOString() : new Date().toISOString(),
                        companyId: resolvedCompanyId
                    };

                    const targetRooms = new Set([
                        `company_${resolvedCompanyId.toString()}`,
                        `feeder_${id.toString()}`,
                        "role_platform-owner"
                    ]);

                    targetRooms.forEach((room) => {
                        req.io.to(room).emit("powerStatusUpdated", powerStatusPayload);
                    });
                    // Consumers receive a scope-neutral hint. They must re-fetch their authorized REST status.
                    req.io.to(`consumer_company_${resolvedCompanyId.toString()}`).emit("powerStatusInvalidated", { changed: true });
                    req.io.to(`operator_company_${resolvedCompanyId.toString()}`).emit("powerStatusInvalidated", { changed: true });
                }
            } catch (socketError) {
                console.warn(`[Admin] Socket broadcast non-critical warning for feeder ${feeder.name}:`, socketError.message);
            }

            // --- 5. SECONDARY OPERATION: Area Notifications (Isolated) ---
            try {
                const title = "Power Status Update";
                let message = "";
                if (finalStatus === "on") {
                    message = `Electricity is available in your area (${feeder.name}). Next outage scheduled for: ${parsedOutageTime ? parsedOutageTime.toISOString() : "TBD"}`;
                } else if (finalStatus === "off") {
                    message = `Electricity is disrupted in your area (${feeder.name}). Expected restoration: ${parsedRestoreTime.toISOString()}`;
                } else if (finalStatus === "maintenance") {
                    message = `Maintenance is in progress in your area (${feeder.name}). Expected completion: ${parsedRestoreTime.toISOString()}`;
                }

                await notifyArea({
                    feeder: id,
                    title,
                    message,
                    io: req.io,
                    sender: req.user._id,
                    companyId: resolvedCompanyId,
                    isCustom: false
                });
            } catch (notifError) {
                console.warn(`[Admin] Area notification non-critical warning for feeder ${feeder.name}:`, notifError.message);
            }
        }

        const successful = results.filter(r => r.success);
        const failed = results.filter(r => !r.success);

        // If every requested feeder failed, return 422 with full breakdown
        if (successful.length === 0) {
            return res.status(422).json({
                success: false,
                code: "FEEDER_UPDATE_FAILED",
                message: "Failed to update any of the requested feeders",
                results
            });
        }

        // --- 6. CACHE INVALIDATION (Tenant-scoped, Centralized) ---
        try {
            const companyScope = req.user.companyId ? req.user.companyId.toString() : "*";
            clearAnalyticsCache();
            await invalidateTenantPowerAndAdminCaches(companyScope, targetFeederIds);
        } catch (cacheErr) {
            console.warn("[Admin] Cache invalidation warning:", cacheErr.message);
        }

        return res.status(200).json({
            success: true,
            message: failed.length > 0 ? "Power status partially updated" : "Power status updated successfully",
            results
        });
    } catch (error) {
        console.error("Critical error in update power status:", error);
        return res.status(500).json({
            success: false,
            code: "POWER_STATUS_UPDATE_ERROR",
            message: "Error updating power status: " + error.message,
            error: error.message
        });
    }
});

// Route for Admin/Super Admin to send custom notifications
router.post("/send-notification", authorizeEnhanced("super-admin", "admin", "company-super-admin", "regional-admin"), async (req, res) => {
    const { message, state, lga, ward, feeder } = req.body;

    if (!message) {
        return res.status(400).json({ message: "Message is required" });
    }

    try {
        // If it's a regular admin, ensure they are sending to their assigned feeder
        if (req.user.role === "admin") {
            if (!feeder) {
                return res.status(400).json({ message: "Feeder is required for admin notifications" });
            }
            const isAuthorized = await hasFeederAccess(req.user, feeder);
            if (!isAuthorized) {
                return res.status(403).json({ message: "Not authorized to send notifications to this feeder" });
            }
        }

        await notifyArea({
            state,
            lga,
            ward,
            feeder,
            title: "Announcement",
            message,
            io: req.io,
            sender: req.user._id,
            companyId: req.user.companyId,
            isCustom: true
        });

        res.json({ message: "Notification sent successfully" });
    } catch (error) {
        console.error("Error sending custom notification:", error);
        res.status(500).json({ message: "Error sending notification", error: error.message });
    }
});

export default router;




