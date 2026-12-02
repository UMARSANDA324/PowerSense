import fs from "fs";

// 1. Fix backend/controllers/adminController.js
let adminCode = fs.readFileSync("backend/controllers/adminController.js", "utf8");

// A. Stats caching fix
if (!adminCode.includes("cacheService.set(cacheKey, statsPayload, 30)")) {
  adminCode = adminCode.replace(
    /res\.json\(\{\s*totalUsers,\s*pendingReports,\s*totalReports,\s*powerStatus:\s*powerStatus\s*\|\|\s*\{\s*status:\s*"on",\s*isActive:\s*true,\s*message:\s*"System operational"\s*\}\s*\}\);/,
    `const statsPayload = {
            totalUsers,
            pendingReports,
            totalReports,
            powerStatus: powerStatus || { status: "on", isActive: true, message: "System operational" }
        };
        cacheService.set(cacheKey, statsPayload, 30).catch(() => {});
        res.json(statsPayload);`
  );
  console.log("AdminController: Fixed getSystemStats set caching");
}

// B. Injection substations caching & query optimization
if (!adminCode.includes("buildTenantKey(tenantId, \"injection-substations\"")) {
  const oldSubPattern = /export const getInjectionSubstations = async \(req, res\) => \{\s*try \{\s*if \(!req\.user\) \{\s*return res\.status\(401\)\.json\(\{ message: "User context missing" \}\);\s*\}\s*console\.log\(`Fetching injection substations for user: \$\{req\.user\._id\} \(role: \$\{req\.user\.role\}\)`\);/;

  const newSubHeader = `export const getInjectionSubstations = async (req, res) => {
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

        console.log(\`Fetching injection substations for user: \${req.user._id} (role: \${req.user.role})\`);`;

  adminCode = adminCode.replace(oldSubPattern, newSubHeader);
  console.log("AdminController: Fixed getInjectionSubstations cacheKey declaration and retrieval");
}

// C. Invalidation in assignFeedersToAdmin
if (!adminCode.includes("cacheService.delByPattern(buildTenantKey(companyScope, \"injection-substations\"")) {
  adminCode = adminCode.replace(
    /res\.json\(\{\s*message:\s*"Grid permissions propagated successfully",\s*admin:\s*adminObj\s*\}\);/,
    `// Invalidate affected caches for this company/tenant
        const companyScope = admin.companyId ? admin.companyId.toString() : "*";
        cacheService.delByPattern(buildTenantKey(companyScope, "injection-substations", "*")).catch(() => {});
        cacheService.delByPattern(buildTenantKey(companyScope, "admin-stats", "*")).catch(() => {});

        res.json({
            message: "Grid permissions propagated successfully",
            admin: adminObj
        });`
  );
  console.log("AdminController: Added cache invalidation to assignFeedersToAdmin");
}

fs.writeFileSync("backend/controllers/adminController.js", adminCode, "utf8");

// 2. Enhance backend/controllers/companyController.js with caching and invalidation
let companyCode = fs.readFileSync("backend/controllers/companyController.js", "utf8");
if (!companyCode.includes("cacheService")) {
  companyCode = `import cacheService, { buildTenantKey } from "../services/cacheService.js";\r\n` + companyCode;

  // Cache getCompanyByIdController
  companyCode = companyCode.replace(
    `const { id } = req.params;
        if (denyForeignCompany(req, res, id)) return;
        
        const company = await getCompanyById(id);`,
    `const { id } = req.params;
        if (denyForeignCompany(req, res, id)) return;

        const cacheKey = buildTenantKey(id, "company-metadata");
        const cached = await cacheService.get(cacheKey);
        if (cached) {
            return res.status(200).json(cached);
        }
        
        const company = await getCompanyById(id);`
  );

  companyCode = companyCode.replace(
    `res.status(200).json({
            success: true,
            data: company
        });`,
    `const payload = {
            success: true,
            data: company
        };
        cacheService.set(cacheKey, payload, 120).catch(() => {});
        res.status(200).json(payload);`
  );

  // Invalidate in updateCompanyController
  companyCode = companyCode.replace(
    `const company = await updateCompany(id, updateData);`,
    `const company = await updateCompany(id, updateData);
        cacheService.del(buildTenantKey(id, "company-metadata")).catch(() => {});
        cacheService.delByPattern(buildTenantKey(id, "*")).catch(() => {});`
  );

  fs.writeFileSync("backend/controllers/companyController.js", companyCode, "utf8");
  console.log("CompanyController: Enhanced with caching and invalidation");
}

// 3. Update frontend logout to clear queryClient
let authContextCode = fs.readFileSync("frontend/src/context/AuthContext.jsx", "utf8");
if (!authContextCode.includes("queryClient.clear()")) {
  authContextCode = `import { queryClient } from "../queryClient";\r\n` + authContextCode;
  authContextCode = authContextCode.replace(
    `    window.dispatchEvent(new Event("tenant-logout"));\r\n  };`,
    `    queryClient.clear();\r\n    window.dispatchEvent(new Event("tenant-logout"));\r\n  };`
  );
  if (!authContextCode.includes("queryClient.clear()")) {
    authContextCode = authContextCode.replace(
      `window.dispatchEvent(new Event("tenant-logout"));`,
      `queryClient.clear();\r\n    window.dispatchEvent(new Event("tenant-logout"));`
    );
  }
  fs.writeFileSync("frontend/src/context/AuthContext.jsx", authContextCode, "utf8");
  console.log("AuthContext: Added queryClient.clear() on logout");
}

let authServiceCode = fs.readFileSync("frontend/src/services/authService.js", "utf8");
if (!authServiceCode.includes("queryClient.clear()")) {
  authServiceCode = `import { queryClient } from "../queryClient";\r\n` + authServiceCode;
  authServiceCode = authServiceCode.replace(
    `window.dispatchEvent(new Event("tenant-logout"));`,
    `queryClient.clear();\r\n  window.dispatchEvent(new Event("tenant-logout"));`
  );
  fs.writeFileSync("frontend/src/services/authService.js", authServiceCode, "utf8");
  console.log("AuthService: Added queryClient.clear() on logout");
}

console.log("✅ completeIntegration.js execution complete!");
