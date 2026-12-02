import assert from "node:assert/strict";
import { isSuperAdmin, isAdmin } from "../../frontend/src/constants/roles.js";

function getSidebarLinksForUser(user) {
  const effectiveRole = user?.role || user?.normalizedRole;
  const isSuperAdminUser = isSuperAdmin(effectiveRole);
  const isAdminUser = isAdmin(effectiveRole) || effectiveRole === "regional-admin";

  let sidebarLinks = [];

  if (isSuperAdminUser) {
    sidebarLinks = [
      {
        path: "/super-admin-dashboard",
        label: "Super Admin",
      },
      {
        path: "/admin-dashboard",
        label: "Admin Panel",
      },
    ];
  } else if (isAdminUser) {
    sidebarLinks = [
      {
        path: "/admin-dashboard",
        label: "Admin Panel",
      },
    ];
  } else {
    sidebarLinks = [
      { path: "/", label: "Home" },
      { path: "/all-status", label: "Electricity Status" },
      { path: "/report-issue", label: "Report a Fault" },
      { path: "/status", label: "Power History" },
      { path: "/profile", label: "My Profile" },
    ];

    if (effectiveRole === "platform-owner") {
      sidebarLinks.push({ path: "/platform-owner", label: "Platform Owner" });
    }
  }

  return sidebarLinks;
}

async function runSuperAdminHamburgerTests() {
  console.log("\n========================================================");
  console.log("   NIKOLA SUPER ADMIN HAMBURGER MENU CLEANUP TESTS     ");
  console.log("========================================================\n");

  let passed = 0;
  let total = 0;

  const test = (name, fn) => {
    total++;
    try {
      fn();
      console.log(`✅ [PASS] ${name}`);
      passed++;
    } catch (err) {
      console.error(`❌ [FAIL] ${name}: ${err.message}`);
      process.exitCode = 1;
    }
  };

  test("1. Super Admin role produces exactly 2 hamburger links", () => {
    const user = { role: "super-admin" };
    const links = getSidebarLinksForUser(user);
    assert.strictEqual(links.length, 2, "Must contain exactly 2 links");
    assert.strictEqual(links[0].label, "Super Admin");
    assert.strictEqual(links[0].path, "/super-admin-dashboard");
    assert.strictEqual(links[1].label, "Admin Panel");
    assert.strictEqual(links[1].path, "/admin-dashboard");
  });

  test("2. Company Super Admin role produces exactly 2 hamburger links", () => {
    const user = { role: "company-super-admin" };
    const links = getSidebarLinksForUser(user);
    assert.strictEqual(links.length, 2, "Must contain exactly 2 links");
    assert.strictEqual(links[0].label, "Super Admin");
    assert.strictEqual(links[0].path, "/super-admin-dashboard");
    assert.strictEqual(links[1].label, "Admin Panel");
    assert.strictEqual(links[1].path, "/admin-dashboard");
  });

  test("3. Super Admin menu does NOT contain redundant consumer links", () => {
    const user = { role: "company-super-admin" };
    const links = getSidebarLinksForUser(user);
    const paths = links.map(l => l.path);
    assert.strictEqual(paths.includes("/"), false, "Must not contain /");
    assert.strictEqual(paths.includes("/all-status"), false, "Must not contain /all-status");
    assert.strictEqual(paths.includes("/report-issue"), false, "Must not contain /report-issue");
    assert.strictEqual(paths.includes("/status"), false, "Must not contain /status");
    assert.strictEqual(paths.includes("/profile"), false, "Must not contain /profile");
    assert.strictEqual(paths.includes("/ai-dashboard"), false, "Must not contain /ai-dashboard");
  });

  test("4. Ordinary user hamburger menu is preserved with 5 consumer links", () => {
    const user = { role: "user" };
    const links = getSidebarLinksForUser(user);
    assert.strictEqual(links.length, 5, "Regular user sees 5 items");
    const paths = links.map(l => l.path);
    assert.deepStrictEqual(paths, ["/", "/all-status", "/report-issue", "/status", "/profile"]);
  });

  test("5. Company Admin role produces exactly 1 hamburger link: Admin Panel", () => {
    const user = { role: "admin" };
    const links = getSidebarLinksForUser(user);
    assert.strictEqual(links.length, 1, "Admin sees exactly 1 item");
    assert.strictEqual(links[0].label, "Admin Panel");
    assert.strictEqual(links[0].path, "/admin-dashboard");
  });

  test("6. Regional Admin role produces exactly 1 hamburger link: Admin Panel", () => {
    const user = { role: "regional-admin" };
    const links = getSidebarLinksForUser(user);
    assert.strictEqual(links.length, 1, "Regional Admin sees exactly 1 item");
    assert.strictEqual(links[0].label, "Admin Panel");
    assert.strictEqual(links[0].path, "/admin-dashboard");
  });

  console.log("\n--------------------------------------------------------");
  console.log(`Results: ${passed} passed, ${total - passed} failed, ${total} total`);
  console.log("========================================================\n");
}

runSuperAdminHamburgerTests().catch(err => {
  console.error("Test execution failed:", err);
  process.exit(1);
});
