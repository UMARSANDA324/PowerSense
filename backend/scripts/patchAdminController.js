import fs from "fs";

let content = fs.readFileSync("backend/controllers/adminController.js", "utf8");

// 1. Add import
if (!content.includes("cacheService")) {
  content = `import cacheService, { buildTenantKey } from "../services/cacheService.js";\r\n` + content;
}

// 2. getSystemStats caching
const oldStatsTarget = "export const getSystemStats = async (req, res) => {\r\n    try {\r\n        if (!req.user) {\r\n            return res.status(401).json({ message: \"User context missing\" });\r\n        }";

const newStats = `export const getSystemStats = async (req, res) => {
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
        }`;

content = content.replace(oldStatsTarget, newStats);

// Replace res.json in getSystemStats
const oldResStats = `        res.json({
            totalUsers,
            pendingReports,
            totalReports,
            powerStatus: powerStatus || { status: "on", isActive: true, message: "System operational" }
        });`;

const newResStats = `        const statsPayload = {
            totalUsers,
            pendingReports,
            totalReports,
            powerStatus: powerStatus || { status: "on", isActive: true, message: "System operational" }
        };
        cacheService.set(cacheKey, statsPayload, 30).catch(() => {});
        res.json(statsPayload);`;

content = content.replace(oldResStats, newResStats);

// 3. Optimize getInjectionSubstations and add caching
const oldSubstations = `export const getInjectionSubstations = async (req, res) => {
    try {
        if (!req.user) {
            return res.status(401).json({ message: "User context missing" });
        }

        console.log(\`Fetching injection substations for user: \${req.user._id} (role: \${req.user.role})\`);

        // Get accessible feeder IDs based on user role
        let accessibleFeederIds = [];
        const hasGlobalAccess = ["super-admin", "platform-owner", "company-super-admin"].includes(req.user.role);
        if (hasGlobalAccess) {
            // Super admin & platform owner can see all company feeders
            const companyFilter = { isActive: { $ne: false } };
            if (req.user.role !== "platform-owner" && req.user.companyId) {
                companyFilter.companyId = req.user.companyId;
            }
            const allFeeders = await Feeder.find(companyFilter).select("_id").lean();
            accessibleFeederIds = allFeeders.map(f => f._id.toString());
        } else if (req.user.role === "admin") {
            // Feeder admin only sees their explicitly assigned feeders
            accessibleFeederIds = (req.user.assignedFeeders || []).map(id =>
                id?._id ? id._id.toString() : id.toString()
            );
        }`;

const newSubstations = `export const getInjectionSubstations = async (req, res) => {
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

        console.log(\`Fetching injection substations for user: \${req.user._id} (role: \${req.user.role})\`);

        // Only feeder admin needs to query accessibleFeederIds upfront
        let accessibleFeederIds = [];
        if (req.user.role === "admin") {
            accessibleFeederIds = (req.user.assignedFeeders || []).map(id =>
                id?._id ? id._id.toString() : id.toString()
            );
        }`;

content = content.replace(oldSubstations, newSubstations);

const oldSubRes = `        res.json(substations);`;
const newSubRes = `        cacheService.set(cacheKey, substations, 60).catch(() => {});
        res.json(substations);`;

content = content.replace(oldSubRes, newSubRes);

fs.writeFileSync("backend/controllers/adminController.js", content, "utf8");
console.log("adminController patched successfully");
