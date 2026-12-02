import cacheService, { buildTenantKey, CACHE_TTLS, invalidateTenantPowerAndAdminCaches } from "../services/cacheService.js";
import User from "../models/UserModel.js";
import Report from "../models/Report.js";
import PowerStatus from "../models/PowerStatus.js";
import Feeder from "../models/Location/Feeder.js";
import InjectionSubstation from "../models/Location/InjectionSubstation.js";
import Ward from "../models/Location/Ward.js";
import LGA from "../models/Location/LGA.js";
import State from "../models/Location/State.js";
import Audit from "../models/Audit.js";
import mongoose from "mongoose";
import { getAccessibleFeeders, getFeederQuery } from "../utils/feederAccess.js";
import { normalizeRole, hasHigherOrEqualPrivilege, getManageableRoles, validateRoleAssignment } from "../config/identityConfig.js";
import { getDefaultCompany } from "../services/tenantResolver.js";
import { publishPlatformEvent } from "../services/platformEventDispatcher.js";
import { invalidatePlatformAnalyticsCache } from "../services/platformAnalyticsService.js";

// @desc    Admin test route
// @route   GET /api/admin/test
// @access  Private/Admin
export const adminTest = async (req, res) => {
    res.json({
        message: "Admin access verified! You are authorized as " + req.user.role,
        user: {
            _id: req.user._id,
            fullName: req.user.fullName,
            role: req.user.role
        }
    });
};

// @desc    Get system statistics
// @route   GET /api/admin/stats
// @access  Private/Admin
export const getSystemStats = async (req, res) => {
    try {
        if (!req.user) {
            return res.status(401).json({ message: "User context missing" });
        }

        const tenantId = req.user.companyId || (req.user.role === "platform-owner" ? "platform" : "unscoped");
        const assignedIds = (req.user.assignedFeeders || []).map(f => (f?._id || f).toString()).sort();
        const assignedKey = req.user.role === "admin" ? assignedIds.join(",") : "all";
        const cacheKey = buildTenantKey(tenantId, "admin-stats", req.user.role, assignedKey || "none");

        const cached = await cacheService.get(cacheKey);
        if (cached) {
            return res.json(cached);
        }

        // Get appropriate queries for users and reports based on user role
        let userFeederQuery = {};
        let reportFeederQuery = {};

        if (req.user.role === "admin") {
            const assignedIds = (req.user.assignedFeeders || []).map(f => f?._id || f);
            if (assignedIds.length === 0) {
                userFeederQuery = { _id: null };
                reportFeederQuery = { _id: null };
            } else {
                userFeederQuery = { assignedFeeders: { $in: assignedIds } };
                const feeders = await Feeder.find({ _id: { $in: assignedIds } }).select("name").lean();
                const feederNames = feeders.map(f => f.name);
                reportFeederQuery = { feeder: { $in: feederNames } };
            }
        } else if (req.user.role === "super-admin" || req.user.role === "company-super-admin") {
            if (req.user.companyId) {
                userFeederQuery = { companyId: req.user.companyId };
                reportFeederQuery = { companyId: req.user.companyId };
            }
        }

        let powerStatusQuery = {};
        if (req.user.role === "admin") {
            const assignedIds = (req.user.assignedFeeders || []).map(f => f?._id || f);
            powerStatusQuery = { feeder: { $in: assignedIds } };
        } else if (req.user.role === "super-admin" || req.user.role === "company-super-admin") {
            if (req.user.companyId) {
                powerStatusQuery = { companyId: req.user.companyId };
            }
        }

        // Determine accessible feeders for accurate tenant-scoped grid statistics
        let feederStatsQuery = { isActive: { $ne: false } };
        if (req.user.role !== "platform-owner") {
            if (req.user.companyId) {
                feederStatsQuery.companyId = req.user.companyId;
            } else {
                feederStatsQuery.companyId = null;
            }
        }
        if (req.user.role === "admin") {
            const assignedIds = (req.user.assignedFeeders || []).map(f => f?._id || f);
            feederStatsQuery._id = { $in: assignedIds };
        }

        const accessibleFeeders = await Feeder.find(feederStatsQuery).select("_id name").lean();
        const accessibleFeederIds = accessibleFeeders.map(f => f._id);
        const totalFeeders = accessibleFeeders.length;

        // Query authoritative power statuses for accessible feeders
        const psFilter = { feeder: { $in: accessibleFeederIds } };
        if (req.user.role !== "platform-owner" && req.user.companyId) {
            psFilter.companyId = req.user.companyId;
        }

        // Run counts, status aggregation, and latest powerStatus in parallel
        const [totalUsers, unresolvedReports, totalReports, feederPowerStatuses, powerStatus] = await Promise.all([
            User.countDocuments(userFeederQuery),
            Report.countDocuments({ status: { $ne: "Resolved" }, ...reportFeederQuery }),
            Report.countDocuments(reportFeederQuery),
            PowerStatus.find(psFilter).select("feeder status isActive").lean(),
            PowerStatus.findOne(powerStatusQuery)
                .sort({ updatedAt: -1 })
                .select("feeder status isActive updatedAt lastUpdated")
                .populate("feeder", "name")
                .lean()
        ]);

        const statusMap = new Map();
        for (const ps of feederPowerStatuses) {
            if (ps && ps.feeder) {
                const fKey = (ps.feeder._id || ps.feeder).toString();
                statusMap.set(fKey, ps.status || (ps.isActive ? "on" : "off"));
            }
        }

        let feedersOnline = 0;
        let feedersOffline = 0;
        let feedersMaintenance = 0;

        for (const f of accessibleFeeders) {
            const st = statusMap.get(f._id.toString()) || "off";
            if (st === "on") feedersOnline++;
            else if (st === "maintenance") feedersMaintenance++;
            else feedersOffline++;
        }

        const statsPayload = {
            totalUsers,
            pendingReports: unresolvedReports,
            unresolvedReports,
            totalReports,
            totalFeeders,
            feedersOnline,
            feedersOffline,
            feedersMaintenance,
            powerStatus: powerStatus || { status: "on", isActive: true, message: "System operational" }
        };
        cacheService.set(cacheKey, statsPayload, CACHE_TTLS.ADMIN_STATS).catch(() => {});
        res.json(statsPayload);
    } catch (error) {
        console.error("Error in getSystemStats:", error);
        res.status(500).json({
            message: "Error fetching system stats",
            error: error.message
        });
    }
};

// @desc    Get all users
// @route   GET /api/admin/users
// @access  Private/Admin
export const getAllUsers = async (req, res) => {
    try {
        if (!req.user) {
            return res.status(401).json({ message: "User context missing" });
        }
        const userFeederQuery = req.user.role === "admin" 
            ? await getFeederQuery(req.user, "assignedFeeders") 
            : (req.user.companyId ? { companyId: req.user.companyId } : {});
        
        const users = await User.find(userFeederQuery)
            .select("-password")
            .sort({ createdAt: -1 })
            .lean(); // Faster
        res.json(users);
    } catch (error) {
        console.error("Error in getAllUsers:", error);
        res.status(500).json({ message: error.message });
    }
};

// @desc    Update user / administrator information
// @route   PUT /api/admin/users/:id
// @access  Private/SuperAdmin
export const updateUser = async (req, res) => {
    try {
        const user = await User.findById(req.params.id);

        if (!user) {
            return res.status(404).json({ message: "User not found" });
        }

        // Multi-tenant security check: Company Super Admin can only edit admins in their company
        const isPlatformOwner = req.user?.role === "platform-owner";
        if (!isPlatformOwner) {
            const requesterCompanyId = req.user?.companyId?.toString();
            const targetCompanyId = user.companyId?.toString();
            if (!requesterCompanyId || !targetCompanyId || requesterCompanyId !== targetCompanyId) {
                return res.status(403).json({ 
                    message: "Access denied: You can only edit administrators belonging to your own company" 
                });
            }
        }

        // Protected fields guard: never allow editing companyId, tenantId, password, or internal security flags directly
        if ((req.body.companyId && req.body.companyId.toString() !== user.companyId?.toString()) || req.body.tenantId !== undefined) {
            return res.status(400).json({ message: "Modifying company ownership is prohibited through this endpoint" });
        }
        if (req.body.password !== undefined || req.body.passwordHash !== undefined || req.body.salt !== undefined) {
            return res.status(400).json({ message: "Password changes must use the secure password reset workflow" });
        }
        const protectedSecurityFields = ["isEmailVerified", "failedLoginAttempts", "lockUntil", "tokenVersion", "permissions", "refreshTokens"];
        for (const field of protectedSecurityFields) {
            if (req.body[field] !== undefined) {
                return res.status(400).json({ message: `Modifying protected field '${field}' is prohibited through this endpoint` });
            }
        }

        // Validate and update full name
        if (req.body.fullName !== undefined) {
            const trimmedName = String(req.body.fullName).trim();
            if (!trimmedName || trimmedName.length < 2) {
                return res.status(400).json({ message: "Full name must be at least 2 characters" });
            }
            user.fullName = trimmedName;
        }

        // Validate and update email with uniqueness check
        if (req.body.email !== undefined) {
            const normalizedEmail = String(req.body.email).toLowerCase().trim();
            if (!normalizedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
                return res.status(400).json({ message: "Valid email address is required" });
            }
            if (normalizedEmail !== user.email.toLowerCase()) {
                const existingUser = await User.findOne({ email: normalizedEmail, _id: { $ne: user._id } });
                if (existingUser) {
                    return res.status(400).json({ message: "Email is already in use by another user" });
                }
                user.email = normalizedEmail;
            }
        }

        // Validate and update phone with format + uniqueness check
        if (req.body.phone !== undefined) {
            const trimmedPhone = String(req.body.phone).trim();
            if (trimmedPhone) {
                if (!/^[+\d\s()-]{7,20}$/.test(trimmedPhone)) {
                    return res.status(400).json({ message: "Valid phone number is required" });
                }
                if (trimmedPhone !== user.phone) {
                    const existingPhone = await User.findOne({ phone: trimmedPhone, _id: { $ne: user._id } });
                    if (existingPhone) {
                        return res.status(400).json({ message: "Phone number is already in use by another user" });
                    }
                    user.phone = trimmedPhone;
                }
            } else {
                user.phone = "";
            }
        }

        // Location fields update
        if (req.body.state !== undefined) user.state = req.body.state;
        if (req.body.lga !== undefined) user.lga = req.body.lga;
        if (req.body.ward !== undefined) user.ward = req.body.ward;

        // Validate role assignment if role is being changed
        if (req.body.role && req.body.role !== user.role) {
            const validation = validateRoleAssignment(req.user.role, req.body.role);
            if (!validation.valid) {
                return res.status(403).json({ 
                    message: validation.reason,
                    code: 'ROLE_ASSIGNMENT_INVALID'
                });
            }
            user.role = req.body.role;
        }
        
        if (req.body.isActive !== undefined) {
            user.isActive = Boolean(req.body.isActive);
        }

        const updatedUser = await user.save();
        const normalizedRole = normalizeRole(updatedUser.role);

        // Invalidate affected tenant caches
        const companyScope = updatedUser.companyId ? updatedUser.companyId.toString() : "*";
        invalidateTenantPowerAndAdminCaches(companyScope).catch(() => {});

        publishPlatformEvent({
            type: "user.updated",
            companyId: updatedUser.companyId,
            data: { user: { _id: updatedUser._id, role: updatedUser.role, isActive: updatedUser.isActive, fullName: updatedUser.fullName } }
        });

        try {
            await Audit.createAudit({
                actionType: "user.updated",
                companyId: updatedUser.companyId,
                performedBy: req.user._id,
                userRole: req.user.role,
                action: "Administrator Profile Updated",
                description: `Administrator ${updatedUser.fullName} (${updatedUser.email}) profile updated by ${req.user.fullName || req.user.email}`,
                resourceType: "user",
                resourceId: updatedUser._id,
                resourceName: updatedUser.fullName,
                result: "success"
            });
        } catch (_) {}
        
        res.json({
            _id: updatedUser._id,
            fullName: updatedUser.fullName,
            email: updatedUser.email,
            phone: updatedUser.phone || "",
            state: updatedUser.state || "",
            lga: updatedUser.lga || "",
            ward: updatedUser.ward || "",
            role: updatedUser.role,
            normalizedRole: normalizedRole,
            isActive: updatedUser.isActive,
            companyId: updatedUser.companyId
        });
    } catch (error) {
        console.error("Error in updateUser:", error);
        res.status(500).json({ message: error.message });
    }
};

// @desc    Delete user
// @route   DELETE /api/admin/users/:id
// @access  Private/SuperAdmin
export const deleteUser = async (req, res) => {
    try {
        const user = await User.findById(req.params.id);

        if (user) {
            const normalizedRole = normalizeRole(user.role);
            const requesterNormalizedRole = normalizeRole(req.user.role);
            
            // Check if user can be deleted based on role hierarchy
            if (!hasHigherOrEqualPrivilege(requesterNormalizedRole, normalizedRole)) {
                return res.status(403).json({ 
                    message: "Cannot delete user with equal or higher privilege" 
                });
            }
            
            // Prevent deletion of platform-owner and company-super-admin by lower roles
            if (normalizedRole === 'platform-owner' && requesterNormalizedRole !== 'platform-owner') {
                return res.status(400).json({ message: "Cannot delete platform owner" });
            }
            
            // Legacy check for backward compatibility
            if (user.role === "super-admin" && !["super-admin", "platform-owner"].includes(req.user.role)) {
                return res.status(400).json({ message: "Cannot delete super-admin" });
            }

            // Last Company Super Admin Protection
            if (["company-super-admin", "super-admin"].includes(normalizedRole) && user.companyId) {
                const remainingSuperAdmins = await User.countDocuments({
                    companyId: user.companyId,
                    role: { $in: ["company-super-admin", "super-admin"] },
                    isActive: { $ne: false },
                    _id: { $ne: user._id }
                });
                if (remainingSuperAdmins === 0) {
                    return res.status(400).json({
                        code: "LAST_SUPER_ADMIN",
                        message: "Cannot delete the last active Company Super Admin for this company. Assign another Super Admin first."
                    });
                }
            }
            
            // Clear assigned status on feeders if they exist
            if (user.assignedFeeders && user.assignedFeeders.length > 0) {
                await Feeder.updateMany(
                    { _id: { $in: user.assignedFeeders } },
                    { isAssigned: false }
                );
            }
            await user.deleteOne();

            await Audit.create({
                auditId: `AUD-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
                actionType: "delete-admin",
                companyId: user.companyId || undefined,
                performedBy: req.user._id,
                userRole: req.user.role,
                action: `Deleted ${user.role} account`,
                description: `Removed ${user.fullName} (${user.email}) with role ${user.role}`,
                resourceType: "user",
                resourceId: user._id,
                resourceName: user.fullName || user.email,
                result: "success",
                reason: req.body?.reason || undefined,
                metadata: { deletedRole: user.role, deletedEmail: user.email },
                sourceIP: req.ip
            }).catch((err) => console.error("[Admin Controller] Audit log failed:", err.message));

            publishPlatformEvent({
                type: "user.deleted",
                companyId: user.companyId,
                data: { user: { _id: user._id, role: user.role } }
            });
            publishPlatformEvent({
                type: "dashboard.metric.changed",
                companyId: user.companyId,
                data: { metric: "users" }
            });

            // Invalidate affected caches for this company/tenant and platform dashboard
            invalidatePlatformAnalyticsCache();
            const companyScope = user.companyId ? user.companyId.toString() : "*";
            cacheService.delByPattern(buildTenantKey(companyScope, "admin-stats", "*")).catch(() => {});
            cacheService.delByPattern(buildTenantKey(companyScope, "injection-substations", "*")).catch(() => {});

            res.json({ success: true, message: "User removed and associated grid permissions released" });
        } else {
            res.status(404).json({ message: "User not found" });
        }
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

// Create Admin (SuperAdmin only)
export const createAdmin = async (req, res) => {
    try {
        const { fullName, email, password, state, lga, ward, assignedFeederId, role } = req.body;

        const adminExists = await User.findOne({ email });

        if (adminExists) {
            return res.status(400).json({ message: "Admin already exists" });
        }

        // Validate role assignment if provided
        const userRole = role || "admin"; // Default to admin for backward compatibility
        const validation = validateRoleAssignment(req.user.role, userRole);
        if (!validation.valid) {
            return res.status(403).json({ 
                message: validation.reason,
                code: 'ROLE_ASSIGNMENT_INVALID'
            });
        }

        const companyId = req.user.role === "platform-owner"
            ? req.body.companyId
            : req.user.companyId;
        if (!companyId) {
            return res.status(400).json({ message: "Company context is required" });
        }

        // Validate state against company coverage
        if (req.user.role !== "platform-owner" && state) {
            const allowedStates = req.coverageStateNames || [];
            if (allowedStates.length > 0 && !allowedStates.includes(String(state).trim())) {
                return res.status(403).json({
                    message: `State '${state}' is outside your company's coverage area.`
                });
            }
        }

        // Fetch the feeder to set the feeder string for backwards compatibility
        let feederName = "";
        if (assignedFeederId) {
            const feederObj = await Feeder.findById(assignedFeederId);
            if (feederObj) {
                feederName = feederObj.name;
            }
        }

        const admin = await User.create({
            fullName,
            email,
            password,
            role: userRole,
            state,
            lga,
            ward,
            feeder: feederName,
            assignedFeeders: assignedFeederId ? [assignedFeederId] : [],
            companyId: companyId
        });

        // If we assigned a feeder, update Feeder.isAssigned
        if (assignedFeederId) {
            await Feeder.findByIdAndUpdate(assignedFeederId, { isAssigned: true });
        }

        publishPlatformEvent({
            type: userRole === "company-super-admin" || userRole === "super-admin" ? "superadmin.created" : "admin.created",
            companyId: admin.companyId,
            data: { user: { _id: admin._id, fullName: admin.fullName, role: admin.role } }
        });

        // Invalidate affected caches for this company/tenant
        const companyScope = admin.companyId ? admin.companyId.toString() : "*";
        cacheService.delByPattern(buildTenantKey(companyScope, "admin-stats", "*")).catch(() => {});
        cacheService.delByPattern(buildTenantKey(companyScope, "injection-substations", "*")).catch(() => {});

        const normalizedRole = normalizeRole(admin.role);

        res.status(201).json({
            message: "Admin created successfully",
            admin: {
                _id: admin._id,
                fullName: admin.fullName,
                email: admin.email,
                role: admin.role,
                normalizedRole: normalizedRole,
                feeder: admin.feeder,
                assignedFeeders: admin.assignedFeeders
            },
        });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

// @desc    Get all admins
// @route   GET /api/admin/admins
// @access  Private/SuperAdmin
export const getAllAdmins = async (req, res) => {
    try {
        // CRITICAL: Apply tenant filtering to prevent cross-tenant data leakage
        const includeSuperAdmins = req.user?.role === "platform-owner" && req.query?.includeSuperAdmins === "true";
        const filter = includeSuperAdmins
            ? { role: { $in: ["company-super-admin", "super-admin", "admin", "regional-admin"] } }
            : { role: "admin" };
        
        // Only filter by companyId if user is not platform owner
        if (req.user?.role !== 'platform-owner') {
            if (req.user?.companyId) {
                filter.companyId = req.user.companyId;
            } else {
                // If no companyId and not platform owner, return empty
                filter.companyId = null;
            }
        } else if (req.query?.companyId) {
            filter.companyId = req.query.companyId;
        }
        
        const admins = await User.find(filter)
            .select("-password")
            .populate("companyId", "name code status")
            .populate({
                path: 'assignedFeeders',
                match: { isActive: { $ne: false } },
                select: 'name _id' // Only get needed fields
            })
            .sort({ createdAt: -1 })
            .lean();

        res.json(admins);
    } catch (error) {
        console.error("Error in getAllAdmins:", error);
        res.status(500).json({ message: error.message });
    }
};

// @desc    Get all available feeders (for assignment / Power Control)
// @route   GET /api/admin/all-feeders
// @access  Private/SuperAdmin / Admin
export const getAllFeeders = async (req, res) => {
    try {
        if (!req.user) {
            return res.status(401).json({ message: "User context missing" });
        }

        const tenantId = req.user.companyId || (req.user.role === 'platform-owner' ? 'platform' : 'unscoped');
        const assignedIds = (req.user.assignedFeeders || []).map(f => (f?._id || f).toString()).sort();
        const assignedKey = req.user.role === 'admin' ? assignedIds.join(',') || 'none' : 'all';
        const cacheKey = buildTenantKey(tenantId, "all-feeders", req.user.role, assignedKey);

        const cached = await cacheService.get(cacheKey);
        if (cached) {
            return res.json(cached);
        }

        // CRITICAL: Apply tenant filtering to prevent cross-tenant data leakage
        const filter = { isActive: { $ne: false } };
        
        // Only filter by companyId if user is not platform owner
        if (req.user?.role !== 'platform-owner') {
            if (req.user?.companyId) {
                filter.companyId = req.user.companyId;
            } else {
                filter.companyId = null;
            }
        }

        // ADMIN ROLE: further restrict to only explicitly assigned feeders
        if (req.user?.role === 'admin') {
            filter._id = { $in: assignedIds };
        }
        
        const feeders = await Feeder.find(filter)
            .select('name _id isAssigned injectionSubstationId') // Include injectionSubstationId for substation grouping
            .sort({ name: 1 })
            .lean(); // Lean makes it faster

        cacheService.set(cacheKey, feeders, CACHE_TTLS.ALL_FEEDERS).catch(() => {});
        res.json(feeders);
    } catch (error) {
        console.error("Error in getAllFeeders:", error);
        res.status(500).json({
            message: "Error fetching feeders",
            error: error.message,
            stack: process.env.NODE_ENV === 'development' ? error.stack : undefined
        });
    }
};

// @desc    Assign feeders to an admin
// @route   PUT /api/admin/assign-feeders/:id
// @access  Private/SuperAdmin
export const assignFeedersToAdmin = async (req, res) => {
    try {
        const { feederIds, allowDuplicates = false } = req.body;
        const adminId = req.params.id;

        const admin = await User.findById(adminId);
        if (!admin || (admin.role !== "admin" && admin.role !== "super-admin")) {
            return res.status(404).json({ message: "Admin not found" });
        }

        // Strict validation: Check if any of these feeders are already assigned to OTHER admins
        // CRITICAL: Apply tenant filtering to prevent cross-tenant data leakage
        const conflictFilter = {
            _id: { $ne: adminId },
            assignedFeeders: { $in: feederIds }
        };
        
        // Only filter by companyId if user is not platform owner
        if (req.user?.role !== 'platform-owner') {
            if (req.user?.companyId) {
                conflictFilter.companyId = req.user.companyId;
            } else {
                conflictFilter.companyId = null;
            }
        }
        
        const conflictingUsers = await User.find(conflictFilter).select("fullName assignedFeeders");

        if (conflictingUsers.length > 0) {
            const conflictDetails = conflictingUsers.map(u => ({
                admin: u.fullName,
                feederIds: u.assignedFeeders.filter(f => feederIds.includes(f.toString()))
            }));

            return res.status(400).json({
                message: "One or more feeders are already assigned to other administrators.",
                conflicts: conflictDetails
            });
        }

        // Get the current feeders of this admin to handle cleanup
        const previousFeeders = admin.assignedFeeders || [];

        // Apply new assignments
        admin.assignedFeeders = feederIds;

        // Update the feeder string for backwards compatibility (use first feeder if exists)
        if (feederIds && feederIds.length > 0) {
            const firstFeeder = await Feeder.findById(feederIds[0]);
            if (firstFeeder) {
                admin.feeder = firstFeeder.name;
            }
        } else {
            admin.feeder = "";
        }

        await admin.save();

        // Sync with Feeder model: Update isAssigned status
        // 1. Mark feeders being REMOVED as not assigned
        const removedFeeders = previousFeeders.filter(f => !feederIds.includes(f.toString()));
        if (removedFeeders.length > 0) {
            await Feeder.updateMany(
                { _id: { $in: removedFeeders } },
                { isAssigned: false }
            );
        }

        // 2. Mark feeders being ADDED as assigned
        if (feederIds.length > 0) {
            await Feeder.updateMany(
                { _id: { $in: feederIds } },
                { isAssigned: true }
            );
        }

        const updatedAdmin = await User.findById(adminId)
            .populate({
                path: 'assignedFeeders',
                match: { isActive: { $ne: false } },
                populate: {
                    path: 'wards',
                    populate: {
                        path: 'lga',
                        populate: { path: 'state' }
                    }
                }
            })
            .select("-password");

        const adminObj = updatedAdmin.toObject();
        adminObj.assignedFeeders = adminObj.assignedFeeders.filter(f => f !== null);

        // Invalidate affected caches for this company/tenant
        const companyScope = admin.companyId ? admin.companyId.toString() : "*";
        invalidateTenantPowerAndAdminCaches(companyScope).catch(() => {});

        res.json({
            message: "Grid permissions propagated successfully",
            admin: adminObj
        });
    } catch (error) {
        console.error("Error in assignFeedersToAdmin:", error);
        res.status(500).json({ message: error.message });
    }
};

// @desc    Get current user's profile with assigned feeders
// @route   GET /api/admin/profile
// @access  Private
export const getProfile = async (req, res) => {
    try {
        console.log(`Fetching profile for user: ${req.user._id}`);
        const user = await User.findById(req.user._id)
            .populate({
                path: 'assignedFeeders',
                match: { isActive: { $ne: false } },
                select: 'name _id' // Only get needed fields for frontend
            })
            .select("-password")
            .lean();

        if (!user) {
            console.warn(`User profile not found: ${req.user._id}`);
            return res.status(404).json({ message: "User not found" });
        }

        console.log(`Successfully fetched profile for: ${user.fullName}`);
        res.json(user);
    } catch (error) {
        console.error("Error in getProfile:", error);
        res.status(500).json({
            message: "Error fetching profile",
            error: error.message,
            stack: process.env.NODE_ENV === 'development' ? error.stack : undefined
        });
    }
};

// @desc    Promote a User to Admin with substation and feeder assignment
// @route   PUT /api/admin/promote-to-admin/:id
// @access  Private/SuperAdmin
export const promoteUserToAdmin = async (req, res) => {
    try {
        const { injectionSubstationId, feederId, role } = req.body;
        const userId = req.params.id;

        const user = await User.findById(userId);
        if (!user) {
            return res.status(404).json({ message: "User not found" });
        }

        const normalizedCurrentRole = normalizeRole(user.role);
        const targetRole = role || "admin"; // Default to admin for backward compatibility
        const normalizedTargetRole = normalizeRole(targetRole);

        // Validate role assignment
        const validation = validateRoleAssignment(req.user.role, targetRole);
        if (!validation.valid) {
            return res.status(403).json({ 
                message: validation.reason,
                code: 'ROLE_ASSIGNMENT_INVALID'
            });
        }

        // Legacy checks for backward compatibility
        if (user.role === "super-admin") {
            return res.status(400).json({ message: "Cannot promote super-admin" });
        }

        if (normalizedCurrentRole === 'admin' || normalizedCurrentRole === 'company-super-admin' || normalizedCurrentRole === 'platform-owner') {
            return res.status(400).json({ message: "User is already an admin or higher" });
        }

        // Validate feeder belongs to selected injection substation
        if (feederId && injectionSubstationId) {
            const feeder = await Feeder.findById(feederId);
            if (!feeder) {
                return res.status(404).json({ message: "Feeder not found" });
            }
            
            if (feeder.injectionSubstationId?.toString() !== injectionSubstationId.toString()) {
                return res.status(400).json({ message: "Selected feeder does not belong to the selected injection substation" });
            }
        }

        // Update user role and assignments
        user.role = targetRole;
        
        if (feederId) {
            user.assignedFeeders = [feederId];
            const feeder = await Feeder.findById(feederId);
            if (feeder) {
                user.feeder = feeder.name;
            }
            // Mark feeder as assigned
            await Feeder.findByIdAndUpdate(feederId, { isAssigned: true });
        }

        await user.save();

        // Populate and return updated user
        const updatedUser = await User.findById(userId)
            .populate({
                path: 'assignedFeeders',
                match: { isActive: { $ne: false } },
                select: 'name _id'
            })
            .select("-password");

        // Invalidate affected caches for this company/tenant
        const companyScope = updatedUser.companyId ? updatedUser.companyId.toString() : "*";
        cacheService.delByPattern(buildTenantKey(companyScope, "admin-stats", "*")).catch(() => {});
        cacheService.delByPattern(buildTenantKey(companyScope, "injection-substations", "*")).catch(() => {});

        res.json({
            message: "User promoted successfully",
            user: updatedUser
        });
    } catch (error) {
        console.error("Error in promoteUserToAdmin:", error);
        res.status(500).json({
            message: "Error promoting user",
            error: error.message
        });
    }
};

// @desc    Get all injection substations with associated feeders
// @route   GET /api/admin/injection-substations
// @access  Private/Admin
export const getInjectionSubstations = async (req, res) => {
    try {
        if (!req.user) {
            return res.status(401).json({ message: "User context missing" });
        }

        const tenantId = req.user.companyId || (req.user.role === "platform-owner" ? "platform" : "unscoped");
        const assignedFeedersKey = (req.user.assignedFeeders || []).map(f => (f?._id || f).toString()).sort().join(",") || "all";
        const cacheKey = buildTenantKey(tenantId, "injection-substations", req.user.role, assignedFeedersKey);

        const cached = await cacheService.get(cacheKey);
        if (cached) {
            return res.json(cached);
        }

        console.log(`Fetching injection substations for user: ${req.user._id} (role: ${req.user.role})`);

        // Only feeder admin needs to query accessibleFeederIds upfront to map their assigned substations
        let accessibleFeederIds = [];
        if (req.user.role === "admin") {
            accessibleFeederIds = (req.user.assignedFeeders || []).map(id =>
                id?._id ? id._id.toString() : id.toString()
            );
        }

        console.log(`Accessible feeder count: ${accessibleFeederIds.length}`);

        // Find relevant injection substations
        let substations = [];

        if (req.user.role === "platform-owner") {
            // Platform owner gets all substations
            substations = await InjectionSubstation.find({ status: { $ne: "inactive" } })
                .sort({ name: 1 })
                .lean();
        } else if (req.user.role === "super-admin" || req.user.role === "company-super-admin") {
            // Super admin gets substations in their company
            const query = { status: { $ne: "inactive" } };
            if (req.user.companyId) {
                query.companyId = req.user.companyId;
            }
            substations = await InjectionSubstation.find(query)
                .sort({ name: 1 })
                .lean();
        } else {
            // Feeder admin: find substations that contain at least one of their assigned feeders
            if (accessibleFeederIds.length > 0) {
                const feederObjectIds = accessibleFeederIds.map(id => new mongoose.Types.ObjectId(id));
                const feederSubstationIds = await Feeder.distinct("injectionSubstationId", {
                    _id: { $in: feederObjectIds },
                    isActive: { $ne: false }
                });

                // Filter out null/undefined substationIds
                const validSubstationIds = feederSubstationIds.filter(Boolean);

                if (validSubstationIds.length > 0) {
                    substations = await InjectionSubstation.find({
                        _id: { $in: validSubstationIds },
                        status: { $ne: "inactive" }
                    }).sort({ name: 1 }).lean();
                }
            }
        }

        console.log(`Found ${substations.length} relevant injection substations`);

        // Attach feeders to each substation in ONE bulk query instead of N+1 loop
        const substationIds = substations.map(s => s._id).filter(id => id !== "direct");
        let allSubstationFeeders = [];
        if (substationIds.length > 0) {
            const feederFilter = {
                injectionSubstationId: { $in: substationIds },
                isActive: { $ne: false }
            };
            if (req.user.role === "admin") {
                const accessibleObjIds = accessibleFeederIds.map(id => new mongoose.Types.ObjectId(id));
                feederFilter._id = { $in: accessibleObjIds };
            }
            allSubstationFeeders = await Feeder.find(feederFilter)
                .select('name _id isAssigned injectionSubstationId')
                .sort({ name: 1 })
                .lean();
        }

        const feedersBySubstation = {};
        const coveredFeederIds = new Set();
        allSubstationFeeders.forEach(f => {
            const subId = f.injectionSubstationId?.toString();
            if (subId) {
                if (!feedersBySubstation[subId]) feedersBySubstation[subId] = [];
                feedersBySubstation[subId].push(f);
            }
            coveredFeederIds.add(f._id.toString());
        });

        substations.forEach(s => {
            s.feeders = feedersBySubstation[s._id.toString()] || [];
        });

        // For admin role: also surface assigned feeders with no injectionSubstationId
        // as a synthetic "Direct Feeders" group so they are never silently dropped
        if (req.user.role === "admin" && accessibleFeederIds.length > 0) {
            const uncoveredIds = accessibleFeederIds.filter(id => !coveredFeederIds.has(id));
            if (uncoveredIds.length > 0) {
                const directFeeders = await Feeder.find({
                    _id: { $in: uncoveredIds.map(id => new mongoose.Types.ObjectId(id)) },
                    isActive: { $ne: false }
                }).select('name _id isAssigned injectionSubstationId').sort({ name: 1 }).lean();

                if (directFeeders.length > 0) {
                    substations.push({
                        _id: "direct",
                        name: "Direct Feeders",
                        feeders: directFeeders
                    });
                }
            }
        }

        cacheService.set(cacheKey, substations, CACHE_TTLS.INJECTION_SUBSTATIONS).catch(() => {});
        res.json(substations);
    } catch (error) {
        console.error("Error in getInjectionSubstations:", error);
        res.status(500).json({
            message: "Error fetching injection substations",
            error: error.message,
            stack: process.env.NODE_ENV === 'development' ? error.stack : undefined
        });
    }
};

export default { adminTest, getSystemStats, getAllUsers, updateUser, deleteUser, createAdmin, getAllAdmins, getAllFeeders, assignFeedersToAdmin, getProfile, promoteUserToAdmin, getInjectionSubstations };
