import test from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";

import Company from "../models/Company.js";
import User from "../models/UserModel.js";
import Feeder from "../models/Location/Feeder.js";
import Notification from "../models/Notification.js";
import Audit from "../models/Audit.js";
import cacheService, { buildTenantKey } from "../services/cacheService.js";
import { updateCompanyLogoController } from "../controllers/companyController.js";
import { updateUser } from "../controllers/adminController.js";
import {
  buildAuthorizedNotificationFilter,
  getUserNotifications,
  getUnreadNotificationCount,
  markNotificationAsRead
} from "../controllers/notificationController.js";
import { notifyArea } from "../utils/notificationHelper.js";
import { getMyReferralInfo } from "../controllers/referralController.js";

const mockRes = () => {
  const res = {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    }
  };
  return res;
};

test("Task 1: Company Logo - Replace, Remove, Tenant Isolation & Cache Invalidation", async () => {
  const companyAId = new mongoose.Types.ObjectId();
  const companyBId = new mongoose.Types.ObjectId();
  const adminAId = new mongoose.Types.ObjectId();

  const origFindById = Company.findById;
  const origFindByIdAndUpdate = Company.findByIdAndUpdate;
  const origAuditCreate = Audit.createAudit;
  const origCacheDel = cacheService.del;
  const origCacheDelPattern = cacheService.delByPattern;

  const evictedKeys = [];
  const emittedEvents = [];

  try {
    Company.findById = async (id) => ({
      _id: id,
      name: "KEDCO",
      branding: { logo: "data:image/png;base64,OLD" }
    });
    Company.findByIdAndUpdate = async (id, update) => {
      // Assert no conflicting update operators: update.$set must NOT contain both 'branding' and 'branding.logo'
      assert.equal(update.$set.branding, undefined, "update.$set.branding must not conflict with branding.logo");
      return {
        _id: id,
        name: "KEDCO",
        logo: update.$set.logo,
        branding: { logo: update.$set["branding.logo"] },
        settings: { theme: { logo: update.$set["settings.theme.logo"] } }
      };
    };
    Audit.createAudit = async () => ({});
    cacheService.del = async (k) => { evictedKeys.push(k); return 1; };
    cacheService.delByPattern = async (p) => { evictedKeys.push(p); return 1; };

    const mockIo = {
      to(room) {
        return {
          emit(event, data) {
            emittedEvents.push({ room, event, data });
          }
        };
      }
    };

    // 1. Replace logo for own company
    const reqReplace = {
      params: { id: companyAId.toString() },
      body: { logo: "data:image/png;base64,NEWLOGO" },
      user: { _id: adminAId, role: "company-super-admin", companyId: companyAId },
      io: mockIo
    };
    const resReplace = mockRes();
    await updateCompanyLogoController(reqReplace, resReplace);
    assert.equal(resReplace.statusCode, 200);
    assert.equal(resReplace.body.data.logo, "data:image/png;base64,NEWLOGO");
    assert.equal(resReplace.body.data.settings.theme.logo, "data:image/png;base64,NEWLOGO");
    assert.ok(evictedKeys.includes(buildTenantKey(companyAId.toString(), "company-metadata")));
    assert.equal(emittedEvents[0].room, `company_${companyAId.toString()}`);

    // 2. Remove logo for own company
    const reqRemove = {
      params: { id: companyAId.toString() },
      body: { logo: null },
      user: { _id: adminAId, role: "company-super-admin", companyId: companyAId },
      io: mockIo
    };
    const resRemove = mockRes();
    await updateCompanyLogoController(reqRemove, resRemove);
    assert.equal(resRemove.statusCode, 200);
    assert.equal(resRemove.body.data.logo, null);
    assert.equal(resRemove.body.data.branding.logo, null);
    assert.equal(resRemove.body.data.settings.theme.logo, null);

    // 3. Reject cross-company logo update
    const reqForeign = {
      params: { id: companyBId.toString() },
      body: { logo: "data:image/png;base64,HACK" },
      user: { _id: adminAId, role: "company-super-admin", companyId: companyAId }
    };
    const resForeign = mockRes();
    await updateCompanyLogoController(reqForeign, resForeign);
    assert.equal(resForeign.statusCode, 403);

    // 4. Reject invalid logo format
    const reqInvalid = {
      params: { id: companyAId.toString() },
      body: { logo: "javascript:alert(1)" },
      user: { _id: adminAId, role: "company-super-admin", companyId: companyAId }
    };
    const resInvalid = mockRes();
    await updateCompanyLogoController(reqInvalid, resInvalid);
    assert.equal(resInvalid.statusCode, 400);
  } finally {
    Company.findById = origFindById;
    Company.findByIdAndUpdate = origFindByIdAndUpdate;
    Audit.createAudit = origAuditCreate;
    cacheService.del = origCacheDel;
    cacheService.delByPattern = origCacheDelPattern;
  }
});

test("Task 2: Admin Editing - Validation, Protected Fields & Tenant Isolation", async () => {
  const companyAId = new mongoose.Types.ObjectId();
  const companyBId = new mongoose.Types.ObjectId();
  const adminTargetId = new mongoose.Types.ObjectId();
  const superAdminId = new mongoose.Types.ObjectId();

  const origUserFindById = User.findById;
  const origUserFindOne = User.findOne;
  const origAuditCreate = Audit.createAudit;

  try {
    Audit.createAudit = async () => ({});
    User.findOne = async () => null;

    const targetAdminDoc = {
      _id: adminTargetId,
      fullName: "Old Name",
      email: "old@kedco.ng",
      phone: "+2348000000001",
      role: "admin",
      isActive: true,
      companyId: companyAId,
      async save() { return this; }
    };

    User.findById = async (id) => {
      if (id === adminTargetId.toString()) return targetAdminDoc;
      return null;
    };

    // 1. Valid edit within same company
    const resOk = mockRes();
    await updateUser({
      params: { id: adminTargetId.toString() },
      body: { fullName: "New Admin Name", email: "newadmin@kedco.ng", phone: "+2348000000099" },
      user: { _id: superAdminId, role: "company-super-admin", companyId: companyAId, fullName: "Super Admin" }
    }, resOk);
    assert.equal(resOk.statusCode, 200);
    assert.equal(resOk.body.fullName, "New Admin Name");
    assert.equal(resOk.body.email, "newadmin@kedco.ng");

    // 2. Reject invalid email
    const resBadEmail = mockRes();
    await updateUser({
      params: { id: adminTargetId.toString() },
      body: { email: "not-an-email" },
      user: { _id: superAdminId, role: "company-super-admin", companyId: companyAId }
    }, resBadEmail);
    assert.equal(resBadEmail.statusCode, 400);

    // 3. Reject invalid phone
    const resBadPhone = mockRes();
    await updateUser({
      params: { id: adminTargetId.toString() },
      body: { phone: "abc" },
      user: { _id: superAdminId, role: "company-super-admin", companyId: companyAId }
    }, resBadPhone);
    assert.equal(resBadPhone.statusCode, 400);

    // 4. Reject protected fields (companyId / password / isEmailVerified)
    const resProtected = mockRes();
    await updateUser({
      params: { id: adminTargetId.toString() },
      body: { isEmailVerified: true },
      user: { _id: superAdminId, role: "company-super-admin", companyId: companyAId }
    }, resProtected);
    assert.equal(resProtected.statusCode, 400);

    // 5. Reject cross-company admin edit
    const resCrossCompany = mockRes();
    await updateUser({
      params: { id: adminTargetId.toString() },
      body: { fullName: "Cross Tenant" },
      user: { _id: superAdminId, role: "company-super-admin", companyId: companyBId }
    }, resCrossCompany);
    assert.equal(resCrossCompany.statusCode, 403);
  } finally {
    User.findById = origUserFindById;
    User.findOne = origUserFindOne;
    Audit.createAudit = origAuditCreate;
  }
});

test("Task 3: Strict Feeder-Scoped & Tenant-Isolated Notifications", async () => {
  const companyAId = new mongoose.Types.ObjectId();
  const feeder1Id = new mongoose.Types.ObjectId();
  const userId = new mongoose.Types.ObjectId();
  const otherUserId = new mongoose.Types.ObjectId();
  const createdAt = new Date("2026-11-20T00:00:00Z");

  const origFeederFind = Feeder.find;
  const origNotifFind = Notification.find;
  const origNotifCount = Notification.countDocuments;
  const origNotifFindById = Notification.findById;
  const origCacheGet = cacheService.get;
  const origCacheSet = cacheService.set;

  try {
    cacheService.get = async () => null;
    cacheService.set = async () => true;
    Feeder.find = () => ({
      select: () => ({
        lean: async () => [{ _id: feeder1Id, name: "Feeder Alpha" }]
      })
    });

    // Build filter for regular user on Feeder Alpha
    const { filter: userFilter, authorizedFeeders } = await buildAuthorizedNotificationFilter({
      _id: userId,
      role: "user",
      companyId: companyAId,
      feeder: "Feeder Alpha",
      createdAt
    });
    assert.deepEqual(authorizedFeeders, ["Feeder Alpha"]);
    assert.equal(String(userFilter.companyId), companyAId.toString());
    assert.ok(userFilter.createdAt.$gte instanceof Date);
    assert.ok(Array.isArray(userFilter.$or));

    // Build filter for newly created admin with NO assigned feeders
    const { filter: newAdminFilter, authorizedFeeders: newAdminFeeders } = await buildAuthorizedNotificationFilter({
      _id: userId,
      role: "admin",
      companyId: companyAId,
      assignedFeeders: [],
      createdAt
    });
    assert.deepEqual(newAdminFeeders, []);
    // Only non-feeder notifications allowed
    assert.equal(newAdminFilter.$or.length, 3);

    // Unread count uses the same filter
    let capturedCountFilter = null;
    Notification.countDocuments = async (f) => {
      capturedCountFilter = f;
      return 2;
    };
    const resCount = mockRes();
    await getUnreadNotificationCount({
      user: { _id: userId, role: "admin", companyId: companyAId, assignedFeeders: [feeder1Id], createdAt }
    }, resCount);
    assert.equal(resCount.statusCode, 200);
    assert.equal(resCount.body.count, 2);
    assert.equal(capturedCountFilter.read, false);
    assert.equal(String(capturedCountFilter.companyId), companyAId.toString());

    // Mark-as-read blocks another user's notification
    Notification.findById = async () => ({
      _id: new mongoose.Types.ObjectId(),
      user: otherUserId,
      companyId: companyAId
    });
    const resMarkForeign = mockRes();
    await markNotificationAsRead({
      params: { id: new mongoose.Types.ObjectId().toString() },
      user: { _id: userId, role: "user", companyId: companyAId }
    }, resMarkForeign);
    assert.equal(resMarkForeign.statusCode, 403);
  } finally {
    Feeder.find = origFeederFind;
    Notification.find = origNotifFind;
    Notification.countDocuments = origNotifCount;
    Notification.findById = origNotifFindById;
    cacheService.get = origCacheGet;
    cacheService.set = origCacheSet;
  }
});
