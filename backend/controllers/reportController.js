import cacheService, { buildTenantKey } from "../services/cacheService.js";
import mongoose from "mongoose";
import crypto from "node:crypto";
import { resolvePowerReadScope, resolveScopedFeeder } from "../services/powerReadScope.js";
let reportIndexPromise;
const ensureReportKeyIndex = () => reportIndexPromise ||= Report.collection.createIndex(
  { user: 1, companyId: 1, idempotencyKey: 1 },
  { unique: true, partialFilterExpression: { idempotencyKey: { $type: "string" } }, name: "report_idempotency_v1" }
).catch(err => { reportIndexPromise = undefined; throw err; });
const requestHash = values => crypto.createHash("sha256").update(JSON.stringify(values)).digest("hex");
const safeReportResponse = report => {
  const value = report?.toObject ? report.toObject() : { ...report };
  delete value.idempotencyKey; delete value.requestHash;
  return value;
};
import Report from "../models/Report.js";
import Notification from "../models/Notification.js";
import User from "../models/UserModel.js";
import Feeder from "../models/Location/Feeder.js";
import { hasFeederAccess, getAccessibleFeeders, getFeederQuery } from "../utils/feederAccess.js";
import { sendBulkNotifications } from "../utils/notificationHelper.js";
import { analyzeReportWithAI } from "../services/aiService.js";
import { resolveTenantIdFromUser, getDefaultCompany } from "../services/tenantResolver.js";
import { publishPlatformEvent } from "../services/platformEventDispatcher.js";
import { trackAnalyticsEvent } from "../services/analyticsTrackingService.js";

// Helper function to get company ID from request
async function getCompanyIdFromRequest(req) {
  // If user is platform-owner, return null (no filter)
  if (req.user && req.user.role === "platform-owner") {
    return null;
  }
  // Try req.user.companyId first
  if (req.user && req.user.companyId) {
    return req.user.companyId;
  }
  // Fallback to resolveTenantIdFromUser
  if (req.user && req.user._id) {
    return await resolveTenantIdFromUser(req.user._id);
  }
  // CRITICAL: Do NOT fall back to default company - this causes cross-tenant data leakage
  return null;
}

// Helper function to build tenant query filter
async function buildTenantQuery(req) {
  const companyId = await getCompanyIdFromRequest(req);
  if (companyId) {
    return { companyId };
  }
    return { companyId: null };
}

// @desc    Submit a new report
// @route   POST /api/reports
// @access  Private
export const createReport = async (req, res) => {
    const { fullName, phone, area, feeder, issueType, description } = req.body || {};
    let duplicateFilter, fingerprint;

    if ([[fullName,160],[phone,40],[area,160],[feeder,160],[issueType,60],[description,2000]]
          .some(([value,max])=>typeof value !== "string" || !value.trim() || value.length>max) ||
        !["Power Outage","Low Voltage","Transformer Fault","Cable Issue","Other"].includes(issueType)) {
        trackAnalyticsEvent({
            eventName: "report_submission_failed",
            feature: "report",
            userId: req.user?._id || null,
            companyId: req.user?.companyId || null,
            role: req.user?.role || null,
            state: req.user?.state || null,
            metadata: { error: "Validation failed - missing required fields" }
        });
        return res.status(400).json({ message: "All fields are required." });
    }

    try {
        const companyId = req.user?.role === "platform-owner"
            ? req.body.companyId
            : await getCompanyIdFromRequest(req);
        if (!companyId) {
            trackAnalyticsEvent({
                eventName: "report_submission_failed",
                feature: "report",
                userId: req.user?._id || null,
                role: req.user?.role || null,
                state: req.user?.state || null,
                metadata: { error: "Missing company context" }
            });
            return res.status(400).json({ message: "Company context is required." });
        }
        const scope = await resolvePowerReadScope(req.user);
        const selected = resolveScopedFeeder(scope, feeder);
        if (!selected || String(selected.companyId) !== String(companyId)) return res.status(403).json({ message: "Feeder is outside your available area." });
        const key = req.get("Idempotency-Key");
        if ((req.auth?.mobile || key) && (typeof key !== "string" || !/^[A-Za-z0-9_-]{16,128}$/.test(key))) {
            return res.status(400).json({ message: "Valid Idempotency-Key header required." });
        }
        const fields = { fullName: fullName.trim(), phone: phone.trim(), area: area.trim(),
            feeder: selected.name, issueType, description: description.trim(), user: req.user._id, companyId };
        if (key) {
            await ensureReportKeyIndex();
            duplicateFilter = { user: req.user._id, companyId, idempotencyKey: key };
            fingerprint = requestHash(fields);
            const existing = await Report.findOne(duplicateFilter).select("+requestHash").lean();
            if (existing) return existing.requestHash === fingerprint
                ? res.status(200).json({ message: "Report already received.", report: safeReportResponse(existing) })
                : res.status(409).json({ message: "Idempotency key already used for a different report." });
            fields.idempotencyKey = key; fields.requestHash = fingerprint;
        }
        const report = await Report.create(fields);

        // --- AUTOMATED AI REPORT ANALYSIS ---
        try {
            await analyzeReportWithAI(report._id);
        } catch (aiErr) {
            console.error("[Report Controller] Auto AI Analysis error:", aiErr.message);
        }

        // Re-fetch the report to obtain AI-populated fields
        const populatedReport = await Report.findById(report._id);

        publishPlatformEvent({
            type: "report.created",
            companyId: populatedReport.companyId,
            data: { report: { _id: populatedReport._id, issueType: populatedReport.issueType, status: populatedReport.status, severity: populatedReport.severity } }
        });

        // --- PRODUCT ANALYTICS EVENT TRACKING ---
        trackAnalyticsEvent({
            eventName: "report_created",
            feature: "report",
            userId: req.user?._id || null,
            companyId: populatedReport.companyId,
            role: req.user?.role || null,
            state: req.user?.state || null,
            metadata: { reportId: populatedReport._id, issueType: populatedReport.issueType }
        });

        // --- REAL-TIME EMISSION TO TENANT ADMINS ---
        if (req.io) {
            const companyRoom = populatedReport.companyId ? `company_${populatedReport.companyId}` : null;
            if (companyRoom) {
                req.io.to(companyRoom).to("role_platform-owner").emit("newReport", { changed: true });
                req.io.to(companyRoom).to("role_platform-owner").emit("reportAnalyzed", { changed: true });
            } else {
                req.io.to("role_platform-owner").emit("newReport", { changed: true });
                req.io.to("role_platform-owner").emit("reportAnalyzed", { changed: true });
            }
        }

        // --- REAL-TIME NOTIFICATIONS TO AREA ADMIN & SUPER ADMIN ---
        
        // 1. Resolve user's registered area and feeder using trusted server-side context where available
        const effectiveArea = req.user?.ward || req.user?.lga || area;
        const effectiveFeeder = selected.name;

        // 2. Resolve feeder object and ID
        const isFeederObjectId = mongoose.Types.ObjectId.isValid(effectiveFeeder);
        const feederLookup = isFeederObjectId ? { _id: effectiveFeeder } : { name: effectiveFeeder };
        if (companyId) feederLookup.companyId = companyId;
        const feederObj = await Feeder.findOne(feederLookup);
        const resolvedFeederId = feederObj ? feederObj._id : (isFeederObjectId ? effectiveFeeder : null);
        const resolvedFeederName = feederObj ? feederObj.name : effectiveFeeder;

        // 3. Find assigned administrator(s) for this feeder and tenant super admins
        // CRITICAL: Strictly apply tenant filtering to prevent cross-tenant notifications
        const orConditions = [
            { role: "super-admin" },
            { role: "company-super-admin" }
        ];

        if (resolvedFeederId) {
            orConditions.push(
                { role: "admin", assignedFeeders: resolvedFeederId },
                { role: "regional-admin", assignedFeeders: resolvedFeederId }
            );
        }

        const baseFilter = {
            $or: orConditions,
            notificationPreference: { $ne: "off" }
        };
        
        // Every report targets only the report's tenant, regardless of actor.
        baseFilter.companyId = companyId;
        baseFilter.isActive = { $ne: false };
        
        const admins = await User.find(baseFilter).select("_id role notificationPreference email phone companyId");

        if (admins.length > 0) {
            const adminIds = admins.map(a => a._id);
            const severityLabel = (populatedReport.severity || "medium").toUpperCase();
            const title = `New User Report: ${populatedReport.issueType || "Incident"} 🚨`;
            const message = `A new ${populatedReport.issueType} report has been submitted in ${effectiveArea}.\nFeeder: ${resolvedFeederName}\nSeverity: ${severityLabel}\nStatus: ${populatedReport.status}\nReport ID: ${populatedReport._id}`;
            
            await sendBulkNotifications({
                userIds: adminIds,
                title,
                message,
                adminTitle: title,
                adminMessage: message,
                io: req.io,
                sender: req.user?._id || null,
                targetArea: { feeder: resolvedFeederName, ward: effectiveArea, companyId },
                isCustom: false
            });
        }

        const companyScope = populatedReport.companyId ? populatedReport.companyId.toString() : "*";
        cacheService.delByPattern(buildTenantKey(companyScope, "admin-stats", "*")).catch(() => {});

        res.status(201).json({ message: "Report submitted successfully.", report: safeReportResponse(populatedReport) });
    } catch (error) {
        if (duplicateFilter && error.code === 11000) {
            const existing = await Report.findOne(duplicateFilter).select("+requestHash").lean();
            if (existing) return existing.requestHash === fingerprint
                ? res.status(200).json({ message: "Report already received.", report: safeReportResponse(existing) })
                : res.status(409).json({ message: "Idempotency key already used for a different report." });
        }
        console.error("Error in createReport:", error.name);
        trackAnalyticsEvent({
            eventName: "report_submission_failed",
            feature: "report",
            userId: req.user?._id || null,
            companyId: req.user?.companyId || null,
            role: req.user?.role || null,
            state: req.user?.state || null,
            metadata: { error: error.message }
        });
        res.status(500).json({ message: "Unable to process report request." });
    }
};

// @desc    Get all reports
// @route   GET /api/reports
// @access  Private/Admin
export const getAllReports = async (req, res) => {
    try {
        const role = req.user.role;
        let filter;
        if (role === "platform-owner") filter = {};
        else if (!req.user.companyId) return res.json([]);
        else if (["super-admin", "company-super-admin"].includes(role)) filter = { companyId: req.user.companyId };
        else if (["admin", "regional-admin"].includes(role)) {
            const scope = await resolvePowerReadScope(req.user);
            filter = { companyId: req.user.companyId, feeder: { $in: scope.rows.map(row => row.name) } };
        } else return res.status(403).json({ message: "Not authorized" });
        const reports = await Report.find(filter).sort({ createdAt: -1, _id: -1 });
        res.json(reports);
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

// @desc    Get logged-in user's reports
// @route   GET /api/reports/my
// @access  Private
export const getMyReports = async (req, res) => {
    try {
        const filter = { user: req.user._id };
        if (req.auth?.mobile) {
            const page = Number(req.query.page ?? 1), limit = Number(req.query.limit ?? 20);
            if (!Number.isSafeInteger(page) || page < 1 || page > 10000 || !Number.isSafeInteger(limit) || limit < 1 || limit > 100)
                return res.status(400).json({ message: "Invalid pagination" });
            const [reports, total] = await Promise.all([Report.find(filter).sort({ createdAt: -1, _id: -1 }).skip((page-1)*limit).limit(limit).lean(), Report.countDocuments(filter)]);
            return res.json({ reports, pagination: { page, limit, total, pages: Math.ceil(total/limit) } });
        }
        const reports = await Report.find(filter).sort({ createdAt: -1 });
        res.json(reports);
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

// @desc    Update report status (Admin only)
// @route   PUT /api/reports/:id/status
// @access  Private/Admin
export const updateReportStatus = async (req, res) => {
    const { status } = req.body;
    try {
        const report = await Report.findById(req.params.id);
        if (!report) return res.status(404).json({ message: "Report not found." });

        // Enforce strict tenant isolation before feeder check
        if (req.user.role !== "platform-owner" && req.user.companyId && report.companyId) {
            if (report.companyId.toString() !== req.user.companyId.toString()) {
                return res.status(403).json({ message: "Access denied: report belongs to another company." });
            }
        }

        // Verify admin has access to this feeder
        const hasAccess = await hasFeederAccess(req.user, report.feeder);
        if (!hasAccess) {
            return res.status(403).json({ message: "You don't have access to this feeder." });
        }

        const oldStatus = report.status;
        report.status = status;
        await report.save();

        if (req.io) {
            const companyRoom = report.companyId ? `company_${report.companyId}` : null;
            if (companyRoom) {
                req.io.to(companyRoom).to("role_platform-owner").emit("reportUpdated", { changed: true });
                req.io.to(companyRoom).to("role_platform-owner").emit("adminStatsInvalidated", { companyId: report.companyId });
            } else {
                req.io.to("role_platform-owner").emit("reportUpdated", { changed: true });
                req.io.to("role_platform-owner").emit("adminStatsInvalidated", { companyId: report.companyId });
            }
        }

        // If status is changed to Resolved, notify the user
        if (status === "Resolved" && oldStatus !== "Resolved" && report.user) {
            const user = await User.findById(report.user);
            if (user && user.notificationPreference !== "off") {
                await Notification.create({
                    user: user._id,
                    title: "Issue Resolved ✅",
                    message: `Your report regarding "${report.issueType}" in ${report.area} has been marked as resolved. Thank you for your patience!`,
                    method: user.notificationPreference,
                    companyId: report.companyId,
                });
            }
        }

        const companyScope = report.companyId ? report.companyId.toString() : "unscoped";
        cacheService.delByPattern(buildTenantKey(companyScope, "admin-stats", "*")).catch(() => {});

        res.json({ message: "Report status updated.", report });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};
