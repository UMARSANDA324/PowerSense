import fs from "fs";

// 1. Update backend/config/db.js to include closeRedis on shutdown
let dbJs = fs.readFileSync("backend/config/db.js", "utf8");
if (!dbJs.includes("closeRedis")) {
  dbJs = `import { closeRedis } from "./redis.js";\r\n` + dbJs;
  dbJs = dbJs.replace(
    "await disconnectDB();\r\n  process.exit(0);",
    "await Promise.allSettled([disconnectDB(), closeRedis()]);\r\n  process.exit(0);"
  );
  fs.writeFileSync("backend/config/db.js", dbJs, "utf8");
  console.log("Updated backend/config/db.js with closeRedis");
}

// 2. Update backend/server.js to initialize Redis and add cache observability to /health
let serverJs = fs.readFileSync("backend/server.js", "utf8");
if (!serverJs.includes("initRedis")) {
  serverJs = `import { initRedis, isRedisConnected } from "./config/redis.js";\r\nimport { getMetrics as getCacheMetrics } from "./services/cacheService.js";\r\n` + serverJs;
  
  // Update /health
  const oldHealth = `app.get("/health", (req, res) => {\r\n  res.status(200).json({ status: "ok", environment: process.env.NODE_ENV });\r\n});`;
  const newHealth = `app.get("/health", (req, res) => {\r\n  res.status(200).json({\r\n    status: "ok",\r\n    environment: process.env.NODE_ENV,\r\n    redis: {\r\n      connected: isRedisConnected(),\r\n      metrics: getCacheMetrics()\r\n    }\r\n  });\r\n});`;
  serverJs = serverJs.replace(oldHealth, newHealth);

  // Add initRedis in initializeApp
  serverJs = serverJs.replace(
    "httpServer.listen(PORT,",
    "initRedis().catch((err) => console.warn('[Nikola] Redis init non-blocking warning:', err.message));\r\n\r\n  httpServer.listen(PORT,"
  );

  fs.writeFileSync("backend/server.js", serverJs, "utf8");
  console.log("Updated backend/server.js with Redis initialization and health check");
}

// 3. Update backend/routes/powerRoutes.js
let powerRoutes = fs.readFileSync("backend/routes/powerRoutes.js", "utf8");
if (!powerRoutes.includes("cacheService")) {
  powerRoutes = `import cacheService, { buildTenantKey } from "../services/cacheService.js";\r\n` + powerRoutes;

  // Add caching to /all-status
  const allStatusTarget = `router.get("/all-status", protect, async (req, res) => {\r\n    try {\r\n        let query = {};`;
  const allStatusReplacement = `router.get("/all-status", protect, async (req, res) => {\r\n    try {\r\n        const tenantId = req.user.companyId || (ELEVATED_ROLES.has(req.user.role) && req.user.role === 'platform-owner' ? 'platform' : 'unscoped');\r\n        const roleScope = req.user.role === 'admin' \r\n            ? (req.user.assignedFeeders || []).map(f => (f?._id || f).toString()).sort().join(',') \r\n            : (req.user.state || 'elevated');\r\n        const cacheKey = buildTenantKey(tenantId, "power", "all-status", req.user.role, roleScope || "all");\r\n\r\n        const cached = await cacheService.get(cacheKey);\r\n        if (cached) {\r\n            return res.json(cached);\r\n        }\r\n\r\n        let query = {};`;
  powerRoutes = powerRoutes.replace(allStatusTarget, allStatusReplacement);

  const resJsonStatuses = `        res.json(statuses);\r\n    } catch (error) {\r\n        console.error("Error fetching all-status:", error);`;
  const resJsonStatusesNew = `        cacheService.set(cacheKey, statuses, 15).catch(() => {});\r\n        res.json(statuses);\r\n    } catch (error) {\r\n        console.error("Error fetching all-status:", error);`;
  powerRoutes = powerRoutes.replace(resJsonStatuses, resJsonStatusesNew);

  fs.writeFileSync("backend/routes/powerRoutes.js", powerRoutes, "utf8");
  console.log("Updated backend/routes/powerRoutes.js with caching");
}

// 4. Update backend/routes/adminRoutes.js with invalidations
let adminRoutes = fs.readFileSync("backend/routes/adminRoutes.js", "utf8");
if (!adminRoutes.includes("cacheService")) {
  adminRoutes = `import cacheService, { buildTenantKey } from "../services/cacheService.js";\r\n` + adminRoutes;

  // Invalidate on power-status mutation
  const powerStatusSuccess = `        res.json({\r\n            message: failed.length > 0 ? "Power status partially updated" : "Power status updated successfully",\r\n            results\r\n        });`;
  const powerStatusInvalidate = `        // Invalidate affected power status and admin stats caches\r\n        const companyScope = req.user.companyId ? req.user.companyId.toString() : "*";\r\n        cacheService.delByPattern(buildTenantKey(companyScope, "power", "*")).catch(() => {});\r\n        cacheService.delByPattern(buildTenantKey(companyScope, "admin-stats", "*")).catch(() => {});\r\n\r\n        res.json({\r\n            message: failed.length > 0 ? "Power status partially updated" : "Power status updated successfully",\r\n            results\r\n        });`;
  adminRoutes = adminRoutes.replace(powerStatusSuccess, powerStatusInvalidate);

  fs.writeFileSync("backend/routes/adminRoutes.js", adminRoutes, "utf8");
  console.log("Updated backend/routes/adminRoutes.js with invalidations");
}

// 5. Update backend/controllers/reportController.js with invalidations
let reportController = fs.readFileSync("backend/controllers/reportController.js", "utf8");
if (!reportController.includes("cacheService")) {
  reportController = `import cacheService, { buildTenantKey } from "../services/cacheService.js";\r\n` + reportController;

  // On createReport success
  const createReportSuccess = `        res.status(201).json({\r\n            message: "Report submitted successfully! Our technical team has been dispatched.",\r\n            report\r\n        });`;
  const createReportInvalidate = `        // Invalidate admin stats cache\r\n        const companyScope = report.companyId ? report.companyId.toString() : "*";\r\n        cacheService.delByPattern(buildTenantKey(companyScope, "admin-stats", "*")).catch(() => {});\r\n\r\n        res.status(201).json({\r\n            message: "Report submitted successfully! Our technical team has been dispatched.",\r\n            report\r\n        });`;
  reportController = reportController.replace(createReportSuccess, createReportInvalidate);

  // On updateReportStatus success
  const updateReportSuccess = `        res.json({\r\n            message: \`Report status updated to \${status}\`,\r\n            report\r\n        });`;
  const updateReportInvalidate = `        // Invalidate admin stats cache\r\n        const companyScope = report.companyId ? report.companyId.toString() : "*";\r\n        cacheService.delByPattern(buildTenantKey(companyScope, "admin-stats", "*")).catch(() => {});\r\n\r\n        res.json({\r\n            message: \`Report status updated to \${status}\`,\r\n            report\r\n        });`;
  reportController = reportController.replace(updateReportSuccess, updateReportInvalidate);

  fs.writeFileSync("backend/controllers/reportController.js", reportController, "utf8");
  console.log("Updated backend/controllers/reportController.js with invalidations");
}

// 6. Update backend/controllers/locationController.js with country caching and invalidation
let locationController = fs.readFileSync("backend/controllers/locationController.js", "utf8");
if (!locationController.includes("cacheService")) {
  locationController = `import cacheService, { buildGlobalKey } from "../services/cacheService.js";\r\n` + locationController;

  const oldGetCountries = `export const getCountries = async (req, res) => {\r\n  try {\r\n    const countries = await Country.find({}).sort({ name: 1 }).lean();\r\n    res.json(countries.map(serializeCountry));`;
  const newGetCountries = `export const getCountries = async (req, res) => {\r\n  try {\r\n    const cacheKey = buildGlobalKey("countries", "all");\r\n    const cached = await cacheService.get(cacheKey);\r\n    if (cached) return res.json(cached);\r\n\r\n    const countries = await Country.find({}).sort({ name: 1 }).lean();\r\n    const result = countries.map(serializeCountry);\r\n    cacheService.set(cacheKey, result, 600).catch(() => {});\r\n    res.json(result);`;
  locationController = locationController.replace(oldGetCountries, newGetCountries);

  const oldGetActiveCountries = `export const getActiveCountries = async (req, res) => {\r\n  try {\r\n    const countries = await Country.find({ isActive: { $ne: false }, status: { $ne: "inactive" } }).sort({ name: 1 }).lean();\r\n    res.json(countries.map(serializeCountry));`;
  const newGetActiveCountries = `export const getActiveCountries = async (req, res) => {\r\n  try {\r\n    const cacheKey = buildGlobalKey("countries", "active");\r\n    const cached = await cacheService.get(cacheKey);\r\n    if (cached) return res.json(cached);\r\n\r\n    const countries = await Country.find({ isActive: { $ne: false }, status: { $ne: "inactive" } }).sort({ name: 1 }).lean();\r\n    const result = countries.map(serializeCountry);\r\n    cacheService.set(cacheKey, result, 600).catch(() => {});\r\n    res.json(result);`;
  locationController = locationController.replace(oldGetActiveCountries, newGetActiveCountries);

  // Invalidate countries on createCountry success
  const oldCreateCountryRes = `    res.status(201).json({\r\n      message: "Country created successfully",\r\n      country: serializeCountry(country)\r\n    });`;
  const newCreateCountryRes = `    cacheService.delByPattern(buildGlobalKey("countries", "*")).catch(() => {});\r\n    res.status(201).json({\r\n      message: "Country created successfully",\r\n      country: serializeCountry(country)\r\n    });`;
  locationController = locationController.replace(oldCreateCountryRes, newCreateCountryRes);

  fs.writeFileSync("backend/controllers/locationController.js", locationController, "utf8");
  console.log("Updated backend/controllers/locationController.js with country caching and invalidation");
}

// 7. Update backend/controllers/companyMessageController.js with unread count caching and invalidations
let messageController = fs.readFileSync("backend/controllers/companyMessageController.js", "utf8");
if (!messageController.includes("cacheService")) {
  messageController = `import cacheService, { buildTenantKey } from "../services/cacheService.js";\r\n` + messageController;

  // Cache unread count
  const oldGetUnreadCount = `export const getUnreadCountController = async (req, res) => {\r\n  try {\r\n    const userId = req.user._id;\r\n    const userRole = req.user.role;\r\n    const companyId = await getCompanyIdFromReqUser(req.user);`;
  const newGetUnreadCount = `export const getUnreadCountController = async (req, res) => {\r\n  try {\r\n    const userId = req.user._id;\r\n    const userRole = req.user.role;\r\n    const companyId = await getCompanyIdFromReqUser(req.user);\r\n\r\n    const cacheKey = buildTenantKey(companyId || "platform", "unread-messages", userId.toString());\r\n    const cached = await cacheService.get(cacheKey);\r\n    if (cached !== null) {\r\n      return res.status(200).json(cached);\r\n    }`;
  messageController = messageController.replace(oldGetUnreadCount, newGetUnreadCount);

  const oldUnreadRes = `    res.status(200).json({\r\n      success: true,\r\n      count: directUnread + broadcastUnread\r\n    });`;
  const newUnreadRes = `    const unreadPayload = {\r\n      success: true,\r\n      count: directUnread + broadcastUnread\r\n    };\r\n    cacheService.set(cacheKey, unreadPayload, 10).catch(() => {});\r\n    res.status(200).json(unreadPayload);`;
  messageController = messageController.replace(oldUnreadRes, newUnreadRes);

  // Invalidate on markAsRead
  const oldMarkAsReadRes = `    res.status(200).json({ success: true, message: "Marked as read" });`;
  const newMarkAsReadRes = `    const companyId = await getCompanyIdFromReqUser(req.user);\r\n    cacheService.del(buildTenantKey(companyId || "platform", "unread-messages", userId.toString())).catch(() => {});\r\n    res.status(200).json({ success: true, message: "Marked as read" });`;
  messageController = messageController.replace(oldMarkAsReadRes, newMarkAsReadRes);

  fs.writeFileSync("backend/controllers/companyMessageController.js", messageController, "utf8");
  console.log("Updated backend/controllers/companyMessageController.js with unread message caching");
}

console.log("All backend caching successfully applied!");
