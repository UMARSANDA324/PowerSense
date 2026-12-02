import fs from "fs";

let adminCode = fs.readFileSync("backend/controllers/adminController.js", "utf8");

// Remove redundant feeder scan in getInjectionSubstations for super-admin/platform-owner
if (adminCode.includes("const hasGlobalAccess = [\"super-admin\", \"platform-owner\", \"company-super-admin\"].includes(req.user.role);")) {
  const redundantBlockPattern = /\/\/ Get accessible feeder IDs based on user role[\s\S]*?console\.log\(`Accessible feeder count: \$\{accessibleFeederIds\.length\}`\);/;
  const optimizedBlock = `// Only feeder admin needs to query accessibleFeederIds upfront to map their assigned substations
        let accessibleFeederIds = [];
        if (req.user.role === "admin") {
            accessibleFeederIds = (req.user.assignedFeeders || []).map(id =>
                id?._id ? id._id.toString() : id.toString()
            );
        }

        console.log(\`Accessible feeder count: \${accessibleFeederIds.length}\`);`;

  adminCode = adminCode.replace(redundantBlockPattern, optimizedBlock);
  fs.writeFileSync("backend/controllers/adminController.js", adminCode, "utf8");
  console.log("AdminController: Successfully removed redundant Feeder.find in getInjectionSubstations");
} else {
  console.log("AdminController: redundant block already optimized");
}
