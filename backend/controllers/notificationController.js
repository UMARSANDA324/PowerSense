import Notification from "../models/Notification.js";
import User from "../models/UserModel.js";
import Feeder from "../models/Location/Feeder.js";
import { sendBulkNotifications } from "../utils/notificationHelper.js";
import cacheService, { buildTenantKey } from "../services/cacheService.js";

const escapeRegex = (val) => String(val).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Resolve the list of feeder names the authenticated user is authorized to see notifications for.
 * - Regular users: their registered feeder (plus any assignedFeeders)
 * - Admins / regional-admins: ONLY their currently assignedFeeders
 * - Super-admins / platform-owners: null (unrestricted within their tenant)
 */
const resolveAuthorizedFeederNames = async (reqUser) => {
    if (!reqUser) return [];
    const role = reqUser.role;
    if (["super-admin", "company-super-admin", "platform-owner"].includes(role)) {
        return null; // Tenant-wide
    }

    const feederNames = new Set();
    if (role === "user" && reqUser.feeder) {
        feederNames.add(String(reqUser.feeder).trim());
    }

    const assigned = Array.isArray(reqUser.assignedFeeders) ? reqUser.assignedFeeders : [];
    const idsToLookup = [];
    for (const item of assigned) {
        if (item && typeof item === "object" && item.name) {
            feederNames.add(String(item.name).trim());
        } else if (item) {
            idsToLookup.push(item);
        }
    }

    if (idsToLookup.length > 0) {
        const feederQuery = { _id: { $in: idsToLookup } };
        if (reqUser.companyId) feederQuery.companyId = reqUser.companyId;
        const docs = await Feeder.find(feederQuery).select("name").lean();
        docs.forEach((d) => {
            if (d?.name) feederNames.add(String(d.name).trim());
        });
    }

    return Array.from(feederNames).filter(Boolean);
};

/**
 * Build a strict server-side MongoDB filter for the authenticated user's notifications.
 */
export const buildAuthorizedNotificationFilter = async (reqUser) => {
    const filter = { user: reqUser._id };

    if (reqUser.role !== "platform-owner" && reqUser.companyId) {
        filter.companyId = reqUser.companyId;
    }

    if (reqUser.createdAt) {
        filter.createdAt = { $gte: new Date(reqUser.createdAt) };
    }

    const authorizedFeeders = await resolveAuthorizedFeederNames(reqUser);
    if (authorizedFeeders !== null) {
        const noFeederConditions = [
            { "targetArea.feeder": { $exists: false } },
            { "targetArea.feeder": null },
            { "targetArea.feeder": "" }
        ];
        if (authorizedFeeders.length > 0) {
            const feederRegexes = authorizedFeeders.map((name) => new RegExp(`^${escapeRegex(name)}$`, "i"));
            filter.$or = [
                ...noFeederConditions,
                { "targetArea.feeder": { $in: feederRegexes } }
            ];
        } else {
            filter.$or = noFeederConditions;
        }
    }

    return { filter, authorizedFeeders };
};

const getNotificationScopeKey = (reqUser, authorizedFeeders) => {
    if (authorizedFeeders === null) return "tenant-all";
    if (!authorizedFeeders || authorizedFeeders.length === 0) return "none";
    return authorizedFeeders.slice().sort().join(",");
};

const invalidateUserNotificationCache = async (reqUser) => {
    try {
        const tenantScope = reqUser?.companyId ? reqUser.companyId.toString() : "unscoped";
        await cacheService.delByPattern(buildTenantKey(tenantScope, "notifications", reqUser._id.toString(), "*"));
    } catch (_) {}
};

// @desc    Admin send notification
// @route   POST /api/notifications/send
// @access  Private/Admin
export const sendNotification = async (req, res) => {
    try {
        const { title, message } = req.body;

        if (!title || !message) {
            return res.status(400).json({ message: "Please provide title and message" });
        }

        // CRITICAL: Apply tenant filtering to prevent cross-tenant notifications
        const companyId = req.user?.companyId;
        const userFilter = { notificationPreference: { $ne: "off" } };
        
        // Only filter by companyId if user is not platform owner
        if (req.user?.role !== 'platform-owner') {
            if (companyId) {
                userFilter.companyId = companyId;
            } else {
                // If no companyId and not platform owner, send to no one
                userFilter.companyId = null;
            }
        }

        const users = await User.find(userFilter).select("_id");
        const userIds = users.map(u => u._id);

        if (userIds.length > 0) {
            await sendBulkNotifications({
                userIds,
                title,
                message,
                io: req.io,
                sender: req.user._id,
                isCustom: true
            });
        }

        res.status(201).json({ message: "Notifications sent successfully" });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

// @desc    Get user notifications (strictly tenant + feeder scoped)
// @route   GET /api/notifications
// @access  Private
export const getUserNotifications = async (req, res) => {
    try {
        const { filter, authorizedFeeders } = await buildAuthorizedNotificationFilter(req.user);
        const tenantScope = req.user?.companyId ? req.user.companyId.toString() : "unscoped";
        const scopeKey = getNotificationScopeKey(req.user, authorizedFeeders);
        if (req.auth?.mobile) {
            const page = Number(req.query.page ?? 1), limit = Number(req.query.limit ?? 20);
            if (!Number.isSafeInteger(page) || page < 1 || page > 10000 || !Number.isSafeInteger(limit) || limit < 1 || limit > 100)
                return res.status(400).json({ message: "Invalid pagination" });
            const [notifications, total] = await Promise.all([
              Notification.find(filter).sort({ createdAt: -1, _id: -1 }).skip((page-1)*limit).limit(limit).select("title message read createdAt targetArea").lean(),
              Notification.countDocuments(filter)
            ]);
            return res.json({ notifications, pagination: { page, limit, total, pages: Math.ceil(total/limit) } });
        }
        const cacheKey = buildTenantKey(tenantScope, "notifications", req.user._id.toString(), "list", scopeKey);

        const cached = await cacheService.get(cacheKey);
        if (cached) {
            return res.json(cached);
        }

        const notifications = await Notification.find(filter)
            .sort({ createdAt: -1 })
            .lean();

        cacheService.set(cacheKey, notifications, 15).catch(() => {});
        res.json(notifications);
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

// @desc    Get unread notification count (matches filtered notification list)
// @route   GET /api/notifications/unread-count
// @access  Private
export const getUnreadNotificationCount = async (req, res) => {
    try {
        const { filter, authorizedFeeders } = await buildAuthorizedNotificationFilter(req.user);
        const tenantScope = req.user?.companyId ? req.user.companyId.toString() : "unscoped";
        const scopeKey = getNotificationScopeKey(req.user, authorizedFeeders);
        const cacheKey = buildTenantKey(tenantScope, "notifications", req.user._id.toString(), "unread", scopeKey);

        const cached = await cacheService.get(cacheKey);
        if (cached !== null) {
            return res.json(cached);
        }

        const count = await Notification.countDocuments({ ...filter, read: false });
        const payload = { count };
        cacheService.set(cacheKey, payload, 15).catch(() => {});
        res.json(payload);
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

// @desc    Get single notification detail (strictly scoped)
// @route   GET /api/notifications/:id
// @access  Private
export const getNotificationById = async (req, res) => {
    try {
        const { filter } = await buildAuthorizedNotificationFilter(req.user);
        const notification = await Notification.findOne({ _id: req.params.id, ...filter }).lean();

        if (!notification) {
            return res.status(404).json({ message: "Notification not found" });
        }

        res.json(notification);
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

// @desc    Mark notification as read
// @route   PUT /api/notifications/:id/read
// @access  Private
export const markNotificationAsRead = async (req, res) => {
    try {
        const existing = await Notification.findById(req.params.id);

        if (!existing) {
            return res.status(404).json({ message: "Notification not found" });
        }

        if (existing.user.toString() !== req.user._id.toString()) {
            return res.status(403).json({ message: "Not authorized" });
        }

        if (
            req.user.role !== "platform-owner" &&
            req.user.companyId &&
            existing.companyId &&
            existing.companyId.toString() !== req.user.companyId.toString()
        ) {
            return res.status(403).json({ message: "Not authorized for this tenant" });
        }

        const { filter } = await buildAuthorizedNotificationFilter(req.user);
        const notification = await Notification.findOne({ _id: req.params.id, ...filter });
        if (!notification) {
            return res.status(403).json({ message: "Not authorized to access this feeder notification" });
        }

        notification.read = true;
        await notification.save();
        await invalidateUserNotificationCache(req.user);

        res.json({ message: "Notification marked as read", notification });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

// @desc    Mark all notifications as read
// @route   PUT /api/notifications/read-all
// @access  Private
export const markAllNotificationsAsRead = async (req, res) => {
    try {
        const { filter } = await buildAuthorizedNotificationFilter(req.user);
        await Notification.updateMany(filter, { read: true });
        await invalidateUserNotificationCache(req.user);
        res.json({ message: "All notifications marked as read" });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};
