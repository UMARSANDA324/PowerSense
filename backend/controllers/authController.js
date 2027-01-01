import User from "../models/UserModel.js";
import generateToken from "../utils/generateToken.js";
import bcrypt from "bcryptjs";
import sendEmail from "../utils/sendEmail.js";
import crypto from "crypto";
import Ward from "../models/Location/Ward.js";
import Feeder from "../models/Location/Feeder.js";
import State from "../models/Location/State.js";
import LGA from "../models/Location/LGA.js";
import Country from "../models/Location/Country.js";
import mongoose from "mongoose";
import { normalizeRole, getRoleDisplayInfo, getPermissionsForRole } from "../config/identityConfig.js";
import { getDefaultCompany } from "../services/tenantResolver.js";
import Platform from "../models/Platform.js";
import Company from "../models/Company.js";
import { publishPlatformEvent } from "../services/platformEventDispatcher.js";
import { trackAnalyticsEvent } from "../services/analyticsTrackingService.js";
import { tenantScopeStorage } from "../utils/tenantScope.js";
import { isValidObjectId, toObjectId, parseResourceRef } from "../utils/objectIdUtils.js";
import { applyReferralAttribution } from "../services/referralService.js";
import { generateReferralCodeForUser } from "../utils/referralCodeGenerator.js";


import { revokeUserMobileSessions } from "../services/mobileSessions.js";
const cleanEmail = value => typeof value === "string" ? value.trim().toLowerCase() : "";
const validEmail = value => value.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
const validNewPassword = value => typeof value === "string" && value.length >= 8 && Buffer.byteLength(value) <= 72;
const safePattern = value => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const legacyTokenFor = (req, user) => req.auth?.mobile ? undefined : generateToken(user._id, user.authVersion || 0);

// @desc    Register a new user
// @route   POST /api/auth/register
// @access  Public
export const registerUser = async (req, res) => {
  if (!req.body || Object.keys(req.body).length === 0) {
    return res.status(400).json({ message: "Request body is missing or empty" });
  }
  let { fullName, email, password, phone, role, country, state, lga, ward, feeder, referralCode } = req.body;

  if (typeof fullName !== "string" || !fullName.trim() || fullName.trim().length > 160 || !cleanEmail(email) || !password) {
    return res.status(400).json({ message: "Please provide all required fields: fullName, email, password" });
  }

  // Validate email format
  email = cleanEmail(email);
  if (!validEmail(email)) {
    return res.status(400).json({ message: "Please provide a valid email address" });
  }

  // Validate password strength
  if (!validNewPassword(password)) {
    return res.status(400).json({ message: "Password must be at least 8 characters and at most 72 UTF-8 bytes" });
  }

  if ([country,state,lga,ward,feeder].some(v => v != null && (typeof v !== "string" || v.length > 160))) {
    return res.status(400).json({ message: "Invalid location selector" });
  }

  // Validate dependent location hierarchy (Country -> State -> LGA)
  if (lga && !state) {
    return res.status(400).json({ message: "State must be selected before selecting an LGA" });
  }
  if (state && !country) {
    return res.status(400).json({ message: "Country must be selected before selecting a state" });
  }

  if (country) {
    try {
      const countryRecord = await Country.findOne({
        $or: [
          { name: { $regex: new RegExp(`^${safePattern(country.trim())}$`, "i") } },
          ...(mongoose.Types.ObjectId.isValid(country) ? [{ _id: country }] : [])
        ],
        isActive: { $ne: false },
        status: { $ne: "inactive" }
      });
      if (!countryRecord) {
        return res.status(400).json({ message: "Invalid or inactive country selected" });
      }
      country = countryRecord.name;

      if (state) {
        const stateRecord = await State.findOne({
          $or: [
            { name: { $regex: new RegExp(`^${safePattern(state.trim())}$`, "i") } },
            ...(mongoose.Types.ObjectId.isValid(state) ? [{ _id: state }] : [])
          ],
          country: countryRecord._id,
          isActive: { $ne: false },
          status: { $ne: "inactive" }
        });
        if (!stateRecord) {
          return res.status(400).json({ message: "Invalid state selected for the chosen country" });
        }
        state = stateRecord.name;

        if (lga) {
          const lgaRecord = await LGA.findOne({
            $or: [
              { name: { $regex: new RegExp(`^${safePattern(lga.trim())}$`, "i") } },
              ...(mongoose.Types.ObjectId.isValid(lga) ? [{ _id: lga }] : [])
            ],
            state: stateRecord._id,
            isActive: { $ne: false }
          });
          if (!lgaRecord) {
            return res.status(400).json({ message: "Invalid LGA selected for the chosen state" });
          }
          lga = lgaRecord.name;
        }
      }
    } catch (locErr) {
      console.error("[Register] Error validating location hierarchy:", locErr);
      return res.status(500).json({ message: "Error validating location hierarchy" });
    }
  }

  try {
    const userExists = await User.findOne({ email });

    if (userExists) {
      return res.status(400).json({ message: "User with this email already exists" });
    }

    // Get default company for new user registration
    const defaultCompany = await getDefaultCompany();
    const companyId = defaultCompany ? defaultCompany._id : null;


    const user = await User.create({
      fullName,
      email,
      password,
      phone,
      role: "user", // Enforce user role for public registration
      country,
      state,
      lga,
      ward,
      feeder,
      companyId: companyId // Associate with default company
    });

    if (user) {

      // Apply referral attribution if a code was provided
      if (referralCode) {
        try {
          await applyReferralAttribution(user, referralCode);
        } catch (attributionError) {
          console.warn(`[Register] Referral attribution failed for ${user.email}:`, attributionError.message);
        }
      }

      // Generate the user's own referral code so it's ready immediately
      let newReferralCode = null;
      try {
        newReferralCode = await generateReferralCodeForUser(user._id);
      } catch (genError) {
        console.warn(`[Register] Failed to generate referral code for ${user.email}:`, genError.message);
      }

      publishPlatformEvent({
        type: "user.created",
        companyId: user.companyId,
        data: { user: { _id: user._id, fullName: user.fullName, role: user.role } }
      });

      trackAnalyticsEvent({
        eventName: "user_registered",
        feature: "acquisition",
        userId: user._id,
        companyId: user.companyId,
        role: user.role,
        state: user.state,
        metadata: { source: "public_registration" }
      });

      // Return user data without sensitive information
      res.status(201).json({
        success: true,
        message: "User registered successfully",
        user: {
          _id: user._id,
          fullName: user.fullName,
          email: user.email,
          phone: user.phone,
          country: user.country,
          state: user.state,
          lga: user.lga,
          ward: user.ward,
          feeder: user.feeder,
          role: user.role,
          notificationPreference: user.notificationPreference,
          referralCode: newReferralCode
        },
        token: generateToken(user._id, user.authVersion || 0),
      });
    } else {
      res.status(400).json({ message: "Failed to create user. Please try again." });
    }
  } catch (error) {
    console.error(`[Register] Error creating user ${email}:`, error);

    // Handle specific MongoDB errors
    if (error.code === 11000) {
      return res.status(400).json({ message: "User with this email already exists" });
    }

    res.status(500).json({ message: "Server error during registration. Please try again." });
  }
};


// @desc    Get user profile
// @route   GET /api/auth/profile
// @access  Private
export const getUserProfile = async (req, res) => {
  const user = await User.findById(req.user._id).select("-password").populate("assignedFeeders", "name _id");
  if (!user) {
    return res.status(404).json({ message: "User not found" });
  }

  // Normalize role and get role info
  const normalizedRole = normalizeRole(user.role);
  const roleInfo = getRoleDisplayInfo(user.role);
  const userPermissions = getPermissionsForRole(user.role);

  let companyData = null;
  if (normalizedRole !== "platform-owner" && user.companyId) {
    companyData = await Company.findById(user.companyId).select("name shortName code logo branding profile coverageStates coverageCountry").lean();
  }
  
  // Platform metadata
  let platformMetadata = null;
  if (normalizedRole === 'platform-owner') {
    try {
      const platform = await Platform.getPlatform();
      if (platform) {
        platformMetadata = {
          platformId: platform.platformId,
          name: platform.name,
          version: platform.version,
          status: platform.status,
          settings: platform.settings || {},
          metadata: platform.metadata || {}
        };
      }
    } catch (err) {
      console.error("Error retrieving platform metadata in profile:", err);
    }
  }

  // Add referral code to profile response
  let referralCode = user.referralCode;
  if (!referralCode) {
    // Lazy generation for existing users without codes
    try {
      referralCode = await generateReferralCodeForUser(user._id);
    } catch (err) {
      console.warn("[Profile] Failed to lazy-generate referral code", err.message);
    }
  }

  // Centralized navigation target calculation
  let navigationTarget = "/";
  if (normalizedRole === "platform-owner") {
    navigationTarget = "/platform-owner";
  } else if (normalizedRole === "company-super-admin" || normalizedRole === "super-admin") {
    navigationTarget = "/super-admin-dashboard";
  } else if (normalizedRole === "regional-admin" || normalizedRole === "admin") {
    navigationTarget = "/admin-dashboard";
  } else {
    navigationTarget = "/dashboard";
  }

  res.json({
    _id: user._id,
    fullName: user.fullName,
    email: user.email,
    role: user.role, // Original role for backward compatibility
    normalizedRole: normalizedRole, // Normalized role for new systems
    roleInfo: roleInfo, // Role metadata
    permissions: userPermissions, // User permissions
    phone: user.phone || "",
    state: user.state || "",
    lga: user.lga || "",
    ward: user.ward || "",
    feeder: user.feeder || "",
    assignedFeeders: user.assignedFeeders || [],
    companyId: normalizedRole === "platform-owner" ? null : (user.companyId || null),
    company: normalizedRole === "platform-owner" || !companyData ? null : {
      _id: companyData._id,
      name: companyData.name,
      shortName: companyData.shortName,
      code: companyData.code,
      logo: companyData.logo || companyData.branding?.logo || companyData.profile?.logo || null
    },
    notificationPreference: user.notificationPreference,
    displayName: normalizedRole === "platform-owner" ? "Platform Owner" : user.fullName,
    platformMetadata: platformMetadata || undefined,
    navigationTarget,
    referralCode
  });
};

// @desc    Update user profile
// @route   PUT /api/auth/profile
// @access  Private
//
// IMPORTANT: Uses a two-path strategy to avoid timeout bugs:
//   - FCM token-only updates: single atomic findByIdAndUpdate (no save hooks, 1 DB round-trip)
//   - Full profile updates (password change / ward change): traditional find+save so hooks run correctly
export const updateUserProfile = async (req, res) => {
  try {
    const userId = req.user._id;
    const body = req.body || {};
    if (req.auth?.mobile && body.fcmToken) return res.status(400).json({ message: "Use the mobile push-device endpoint" });
    if (req.auth?.mobile && (body.password || (body.email && cleanEmail(body.email) !== req.user.email))) {
      return res.status(400).json({ message: "Use account security or password reset to change credentials" });
    }
    if (body.fcmToken && (typeof body.fcmToken !== "string" || body.fcmToken.length > 4096 || /\s/.test(body.fcmToken))) {
      return res.status(400).json({ message: "Invalid device token" });
    }

    // --- FCM TOKEN-ONLY PATH ---
    // When only fcmToken (and optional deviceType) are sent, use a single atomic update.
    // This is the hot path called on every page load — must be fast and resilient.
    const isFcmOnlyUpdate = body.fcmToken &&
      Object.keys(body).every(k => ["fcmToken", "deviceType"].includes(k));

    if (isFcmOnlyUpdate) {
      const token = body.fcmToken;
      const deviceType = body.deviceType || "web";
      const now = new Date();

      // Try to update existing token timestamp first (upsert into array element)
      const updateExisting = await User.findOneAndUpdate(
        { _id: userId, "deviceTokens.token": token },
        { $set: { "deviceTokens.$.lastUpdated": now } },
        { new: true, select: "-password" }
      );

      let updatedUser = updateExisting;

      if (!updateExisting) {
        // Token not in array yet — push it
        updatedUser = await User.findByIdAndUpdate(
          userId,
          { $push: { deviceTokens: { token, deviceType, lastUpdated: now } } },
          { new: true, select: "-password" }
        );
      }

      if (!updatedUser) {
        return res.status(404).json({ message: "User not found" });
      }

      // Populate assignedFeeders for the response
      const populatedUser = await User.findById(updatedUser._id).select("-password").populate("assignedFeeders", "name _id");
      const normalizedRole = normalizeRole(populatedUser.role);
      let platformMetadata = null;
      if (normalizedRole === 'platform-owner') {
        try {
          const platform = await Platform.getPlatform();
          if (platform) {
            platformMetadata = {
              platformId: platform.platformId,
              name: platform.name,
              version: platform.version,
              status: platform.status,
              settings: platform.settings || {},
              metadata: platform.metadata || {}
            };
          }
        } catch (err) {
          console.error("Error retrieving platform metadata in fcm update:", err);
        }
      }
      let navigationTarget = "/";
      if (normalizedRole === "platform-owner") {
        navigationTarget = "/platform-owner";
      } else if (normalizedRole === "company-super-admin" || normalizedRole === "super-admin") {
        navigationTarget = "/super-admin-dashboard";
      } else if (normalizedRole === "regional-admin" || normalizedRole === "admin") {
        navigationTarget = "/admin-dashboard";
      } else {
        navigationTarget = "/dashboard";
      }

      return res.json({
        _id: populatedUser._id,
        fullName: populatedUser.fullName,
        email: populatedUser.email,
        role: populatedUser.role,
        phone: populatedUser.phone || "",
        state: populatedUser.state || "",
        lga: populatedUser.lga || "",
        ward: populatedUser.ward || "",
        feeder: populatedUser.feeder || "",
        assignedFeeders: populatedUser.assignedFeeders || [],
        notificationPreference: populatedUser.notificationPreference,
        businessModeEnabled: populatedUser.businessModeEnabled || false,
        businessType: populatedUser.businessType || "other",
        businessRiskScore: populatedUser.businessRiskScore || 0,
        token: legacyTokenFor(req, populatedUser),
        displayName: normalizedRole === "platform-owner" ? "Platform Owner" : populatedUser.fullName,
        platformMetadata: platformMetadata || undefined,
        navigationTarget
      });
    }

    // --- FULL PROFILE UPDATE PATH ---
    // Handles password changes, ward/feeder auto-resolution, and other field updates.
    const user = await User.findById(userId);
    if (!user) {
      return res.status(404).json({ message: "User not found" });
    }

    const newEmail = body.email ? cleanEmail(body.email) : user.email;
    const isEmailChange = newEmail !== user.email;
    if ((body.password || isEmailChange) && (typeof body.currentPassword !== "string" || !await user.matchPassword(body.currentPassword))) {
      return res.status(403).json({ message: "Current password is required to update account credentials" });
    }
    if (!validEmail(newEmail) || (body.password && !validNewPassword(body.password))) {
      return res.status(400).json({ message: "Invalid email or new password policy" });
    }
    user.fullName = body.fullName || user.fullName;
    user.email = newEmail;
    if (isEmailChange && !body.password) user.authVersion = Number(user.authVersion || 0) + 1;

    if (body.phone !== undefined) user.phone = body.phone;

    if (body.password) {
      // Password hashing is handled by pre-save hook in UserModel
      user.password = body.password;
    }

    if (body.notificationPreference) {
      let preference = body.notificationPreference;
      // Map old preferences to new supported ones
      if (preference === "phone") preference = "in-app";
      if (preference === "sms") preference = "push";
      user.notificationPreference = preference;
    }

    if (body.businessModeEnabled !== undefined) {
      user.businessModeEnabled = body.businessModeEnabled === true || body.businessModeEnabled === "true";
    }
    if (body.businessType) user.businessType = body.businessType;
    if (body.businessRiskScore !== undefined) user.businessRiskScore = Number(body.businessRiskScore) || 0;

    // --- GEOGRAPHIC HIERARCHY VALIDATION & FEEDER AUTO-RESOLUTION ---
    if (body.state) {
      const stateTrimmed = String(body.state).trim();

      // 1. If user is assigned to a company, validate that state is in company.coverageStates
      if (user.companyId) {
        const company = await Company.findById(user.companyId);
        if (company && Array.isArray(company.coverageStates) && company.coverageStates.length > 0) {
          const stateDocs = await State.find({
            $or: [
              { _id: { $in: company.coverageStates.filter(st => isValidObjectId(st)).map(st => toObjectId(st)) } },
              { name: { $in: company.coverageStates.map(st => (typeof st === "string" ? st : st?.name)).filter(Boolean) } }
            ]
          }).select("_id name").lean();

          const allowedNames = stateDocs.map(s => s.name.toLowerCase());
          const allowedIds = stateDocs.map(s => s._id.toString());
          const isAllowed = allowedNames.includes(stateTrimmed.toLowerCase()) || allowedIds.includes(stateTrimmed);

          if (!isAllowed) {
            return res.status(400).json({
              message: `Selected state '${stateTrimmed}' is outside your company's authorized coverage states.`
            });
          }
        }
      }

      // 2. Resolve State document
      const stateObj = await State.findOne({
        $or: [
          ...(isValidObjectId(stateTrimmed) ? [{ _id: stateTrimmed }] : []),
          { name: { $regex: new RegExp(`^${stateTrimmed.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i") } }
        ]
      });

      if (stateObj) {
        user.state = stateObj.name;

        // 3. If LGA is provided, validate that it belongs to this state
        if (body.lga) {
          const lgaTrimmed = String(body.lga).trim();
          const lgaObj = await LGA.findOne({
            state: stateObj._id,
            $or: [
              ...(isValidObjectId(lgaTrimmed) ? [{ _id: lgaTrimmed }] : []),
              { name: { $regex: new RegExp(`^${lgaTrimmed.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i") } }
            ]
          });

          if (!lgaObj) {
            return res.status(400).json({
              message: `LGA '${lgaTrimmed}' does not belong to State '${stateObj.name}'.`
            });
          }

          user.lga = lgaObj.name;

          // 4. If Ward/Area is provided, validate that it belongs to this LGA
          if (body.ward) {
            const wardTrimmed = String(body.ward).trim();
            const wardObj = await Ward.findOne({
              lga: lgaObj._id,
              $or: [
                ...(isValidObjectId(wardTrimmed) ? [{ _id: wardTrimmed }] : []),
                { name: { $regex: new RegExp(`^${wardTrimmed.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i") } },
                { wardName: { $regex: new RegExp(`^${wardTrimmed.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i") } }
              ]
            });

            if (!wardObj) {
              return res.status(400).json({
                message: `Area/Ward '${wardTrimmed}' does not belong to LGA '${lgaObj.name}'.`
              });
            }

            user.ward = wardObj.name;

            // 5. Automatically resolve feeder based on new ward safely
            try {
              const feederObj = await Feeder.findOne({
                $or: [
                  { wards: wardObj._id },
                  { wardIds: wardObj._id },
                  { ward: wardObj._id },
                  { communityIds: wardObj._id }
                ]
              });
              if (feederObj) {
                user.feeder = feederObj.name;
                console.log(`Auto-updated feeder to: ${feederObj.name} for ward: ${wardObj.name}`);
              }
            } catch (err) {
              console.error("Auto-feeder update error:", err);
            }
          }
        }
      } else {
        user.state = stateTrimmed;
        if (body.lga) user.lga = body.lga;
        if (body.ward) user.ward = body.ward;
      }
    } else {
      if (body.lga) user.lga = body.lga;
      if (body.ward) user.ward = body.ward;
    }

    // Handle FCM token if included in a full update
    if (body.fcmToken) {
      if (!user.deviceTokens) user.deviceTokens = [];
      const tokenExists = user.deviceTokens.find(dt => dt.token === body.fcmToken);
      if (!tokenExists) {
        user.deviceTokens.push({ token: body.fcmToken, deviceType: body.deviceType || "web", lastUpdated: new Date() });
      } else {
        tokenExists.lastUpdated = new Date();
      }
    }

    const updatedUser = await user.save();
    if (body.password || isEmailChange) await revokeUserMobileSessions(user._id);

    // Populate assignedFeeders for the response
    const populatedUser = await User.findById(updatedUser._id).select("-password").populate("assignedFeeders", "name _id");
    const normalizedRole = normalizeRole(populatedUser.role);
    let platformMetadata = null;
    if (normalizedRole === 'platform-owner') {
      try {
        const platform = await Platform.getPlatform();
        if (platform) {
          platformMetadata = {
            platformId: platform.platformId,
            name: platform.name,
            version: platform.version,
            status: platform.status,
            settings: platform.settings || {},
            metadata: platform.metadata || {}
          };
        }
      } catch (err) {
        console.error("Error retrieving platform metadata in full update:", err);
      }
    }
    let navigationTarget = "/";
    if (normalizedRole === "platform-owner") {
      navigationTarget = "/platform-owner";
    } else if (normalizedRole === "company-super-admin" || normalizedRole === "super-admin") {
      navigationTarget = "/super-admin-dashboard";
    } else if (normalizedRole === "regional-admin" || normalizedRole === "admin") {
      navigationTarget = "/admin-dashboard";
    } else {
      navigationTarget = "/dashboard";
    }

    let companyData = null;
    if (normalizedRole !== "platform-owner" && populatedUser.companyId) {
      const cDoc = await Company.findById(populatedUser.companyId).select("name shortName code logo branding profile coverageStates coverageCountry").lean();
      if (cDoc) {
        companyData = {
          ...cDoc,
          logo: cDoc.logo || cDoc.branding?.logo || cDoc.profile?.logo || null
        };
      }
    }

    res.json({
      _id: populatedUser._id,
      fullName: populatedUser.fullName,
      email: populatedUser.email,
      role: populatedUser.role,
      companyId: populatedUser.companyId,
      company: companyData,
      phone: populatedUser.phone || "",
      state: populatedUser.state || "",
      lga: populatedUser.lga || "",
      ward: populatedUser.ward || "",
      feeder: populatedUser.feeder || "",
      assignedFeeders: populatedUser.assignedFeeders || [],
      notificationPreference: populatedUser.notificationPreference,
      businessModeEnabled: populatedUser.businessModeEnabled || false,
      businessType: populatedUser.businessType || "other",
      businessRiskScore: populatedUser.businessRiskScore || 0,
      token: legacyTokenFor(req, populatedUser),
      displayName: normalizedRole === "platform-owner" ? "Platform Owner" : populatedUser.fullName,
      platformMetadata: platformMetadata || undefined,
      navigationTarget
    });
  } catch (error) {
    console.error("updateUserProfile error:", error);
    res.status(500).json({ message: error.message });
  }
};

// @desc    Auth user & get token
// @route   POST /api/auth/login
// @access  Public
export const loginUser = async (req, res) => {
  if (!req.body || Object.keys(req.body).length === 0) {
    return res.status(400).json({ message: "Request body is missing or empty" });
  }
  let { email, password } = req.body;

  if (!cleanEmail(email) || typeof password !== "string" || !password || Buffer.byteLength(password) > 72) {
    return res.status(400).json({ message: "Please provide email and password" });
  }

  // Validate email format
  email = cleanEmail(email);
  if (!validEmail(email)) {
    return res.status(400).json({ message: "Please provide a valid email address" });
  }

  // Normalize email
  email = email.toLowerCase().trim();

  try {
    // Explicitly select password to ensure it's available for matchPassword
    const user = await User.findOne({ email }).select("+password").populate("assignedFeeders", "name _id");

    if (!user) {
      return res.status(401).json({
        success: false,
        message: "Invalid email or password",
        code: "INVALID_CREDENTIALS"
      });
    }

    if (!user.isActive) {
      return res.status(401).json({
        success: false,
        message: "Your account has been deactivated. Please contact support.",
        code: "ACCOUNT_DEACTIVATED"
      });
    }

    // Task 5: Block Admin/SuperAdmin login for suspended or archived companies
    const adminRoles = ["admin", "super-admin", "company-super-admin", "regional-admin"];
    if (adminRoles.includes(user.role) && user.companyId) {
      const userCompanyDoc = await Company.findById(user.companyId).select("status name suspension");
      if (userCompanyDoc && ["suspended", "archived"].includes(userCompanyDoc.status)) {
        return res.status(403).json({
          success: false,
          message: userCompanyDoc.status === "archived"
            ? `Access denied. Your company (${userCompanyDoc.name}) has been archived. Please contact the Platform Owner.`
            : `Access denied. Your company (${userCompanyDoc.name}) has been suspended. Please contact the Platform Owner.`,
          code: userCompanyDoc.status === "archived" ? "COMPANY_ARCHIVED" : "COMPANY_SUSPENDED",
          suspensionReason: userCompanyDoc.suspension?.reason || "No reason provided",
          suspendedAt: userCompanyDoc.suspension?.suspendedAt
        });
      }
    }

    const isMatch = await user.matchPassword(password);
    if (!isMatch) {
      return res.status(401).json({
        success: false,
        message: "Invalid email or password",
        code: "INVALID_CREDENTIALS"
      });
    }



    // Update last login timestamp (optional)
    user.lastLogin = new Date();
    await user.save();

    trackAnalyticsEvent({
      eventName: "user_login",
      feature: "retention",
      userId: user._id,
      companyId: user.companyId,
      role: user.role,
      state: user.state
    });

    // Normalize role for consistent response
    const normalizedRole = normalizeRole(user.role);
    const roleInfo = getRoleDisplayInfo(user.role);
    const userPermissions = getPermissionsForRole(user.role);

    // Development logging (Task 11)
    if (normalizedRole === "platform-owner" && process.env.NODE_ENV !== "production") {
      console.log(`Platform Owner Login: ${user.email}`);
    }

    // Platform metadata
    let platformMetadata = null;
    if (normalizedRole === 'platform-owner') {
      try {
        const platform = await Platform.getPlatform();
        if (platform) {
          platformMetadata = {
            platformId: platform.platformId,
            name: platform.name,
            version: platform.version,
            status: platform.status,
            settings: platform.settings || {},
            metadata: platform.metadata || {}
          };
        } else {
          platformMetadata = {
            platformId: 'LITHA_PLATFORM',
            name: 'Nikola Platform',
            version: '1.0.0',
            status: 'active',
            settings: {},
            metadata: {}
          };
        }
      } catch (err) {
        console.error("Error retrieving platform metadata:", err);
        platformMetadata = {
          platformId: 'LITHA_PLATFORM',
          name: 'Nikola Platform',
          version: '1.0.0',
          status: 'active',
          settings: {},
          metadata: {}
        };
      }
    }

    // Centralized navigation target calculation (Task 3)
    let navigationTarget = "/";
    if (normalizedRole === "platform-owner") {
      navigationTarget = "/platform-owner";
    } else if (normalizedRole === "company-super-admin" || normalizedRole === "super-admin") {
      navigationTarget = "/super-admin-dashboard";
    } else if (normalizedRole === "regional-admin" || normalizedRole === "admin") {
      navigationTarget = "/admin-dashboard";
    } else {
      navigationTarget = "/dashboard";
    }

    let companyData = null;
    if (normalizedRole !== "platform-owner" && user.companyId) {
      try {
        companyData = await Company.findById(user.companyId).select("name shortName code logo branding profile").lean();
      } catch (e) {
        console.warn(`[Login] Error finding company by ID (${user.companyId}):`, e.message);
      }
    }

    res.json({
      success: true,
      message: "Login successful",
      user: {
        _id: user._id,
        fullName: user.fullName,
        email: user.email,
        phone: user.phone,
        state: user.state,
        lga: user.lga,
        ward: user.ward,
        role: user.role, // Original role for backward compatibility
        normalizedRole: normalizedRole, // Normalized role for new systems
        roleInfo: roleInfo, // Role metadata
        permissions: userPermissions, // User permissions
        feeder: user.feeder,
        assignedFeeders: user.assignedFeeders || [],
        companyId: user.companyId || companyData?._id,
        company: companyData ? { _id: companyData._id, name: companyData.name, shortName: companyData.shortName, code: companyData.code, logo: companyData.logo || companyData.branding?.logo || companyData.profile?.logo || null } : null,
        notificationPreference: user.notificationPreference,
        lastLogin: user.lastLogin,
        displayName: normalizedRole === "platform-owner" ? "Platform Owner" : user.fullName,
        platformMetadata: platformMetadata || undefined,
        navigationTarget
      },
      token: generateToken(user._id, user.authVersion || 0),
      // Task 2 specific top-level fields
      role: normalizedRole,
      displayName: normalizedRole === "platform-owner" ? "Platform Owner" : (roleInfo.name || "Verified User"),
      platformMetadata: platformMetadata || undefined,
      permissions: userPermissions,
      navigationTarget
    });
  } catch (error) {
    console.error("Login failed:", error.name);
    res.status(500).json({
      success: false,
      message: "Server error during login. Please try again.",
      code: "SERVER_ERROR"
    });
  }
};

// Password reset: generic response regardless of account existence; persistent
// per-account cooldown and attempt count; OTP hash is atomically consumed.
const OTP_LIMIT = 6;
const RESET_RESPONSE = { success: true, message: "If the account exists, a password reset code will be sent." };
const otpInput = (email, otp) => validEmail(email) && typeof otp === "string" && /^\d{6}$/.test(otp);
export const forgotPassword = async (req, res) => {
  const email = cleanEmail(req.body?.email);
  if (!validEmail(email)) return res.status(400).json({ message: "Please provide a valid email address." });
  try {
    const otp = crypto.randomInt(100000, 1000000).toString();
    const hash = await bcrypt.hash(otp, 10);
    const now = new Date();
    const user = await User.findOneAndUpdate({ email, isActive: { $ne: false }, $or: [
      { otpRequestedAt: { $exists: false } }, { otpRequestedAt: null },
      { otpRequestedAt: { $lte: new Date(now.getTime() - 60000) } }
    ] }, { $set: { otpCode: hash, otpExpire: new Date(now.getTime() + 600000), otpAttempts: 0, otpRequestedAt: now } }, { new: true });
    if (user) {
      try {
        let timeout;
        try {
          await Promise.race([sendEmail({ email: user.email, subject: "Nikola Password Reset OTP",
            html: `<p>Your Nikola password reset code is <strong>${otp}</strong>. It expires in ten minutes. If you did not request it, ignore this message.</p>` }),
            new Promise((_,reject) => { timeout = setTimeout(()=>reject(new Error("Reset email timeout")),15000); })]);
        } finally { clearTimeout(timeout); }
      } catch (err) {
        console.warn("Password reset email unavailable:", err.name);
      }
    }
    return res.json(RESET_RESPONSE);
  } catch (err) {
    console.error("Password reset request failed:", err.name);
    return res.status(500).json({ message: "Unable to process request" });
  }
};
async function consumeAttempt(email, otp) {
  const user = await User.findOneAndUpdate({ email, isActive: { $ne: false },
    otpExpire: { $gt: new Date() }, otpCode: { $exists: true, $ne: null },
    $or: [{ otpAttempts: { $lt: OTP_LIMIT } }, { otpAttempts: { $exists: false } }]
  }, { $inc: { otpAttempts: 1 } }, { new: true });
  if (!user?.otpCode || !await bcrypt.compare(otp, user.otpCode).catch(() => false)) return null;
  return user;
}
const invalidOtp = res => res.status(400).json({ message: "Invalid or expired reset code. Request a new code." });
export const verifyOTP = async (req, res) => {
  const email = cleanEmail(req.body?.email), otp = req.body?.otp;
  if (!otpInput(email, otp)) return invalidOtp(res);
  try {
    const user = await consumeAttempt(email, otp);
    return user ? res.json({ success: true, message: "OTP verified correctly." }) : invalidOtp(res);
  } catch (err) {
    return res.status(500).json({ message: "Unable to verify reset code" });
  }
};
export const resetPassword = async (req, res) => {
  const email = cleanEmail(req.body?.email), { otp, password } = req.body || {};
  if (!otpInput(email, otp)) return invalidOtp(res);
  if (!validNewPassword(password)) return res.status(400).json({ message: "Password must be at least 8 characters and at most 72 UTF-8 bytes" });
  try {
    const user = await consumeAttempt(email, otp);
    if (!user) return invalidOtp(res);
    const passwordHash = await bcrypt.hash(password, 10);
    const result = await User.updateOne({ _id: user._id, otpCode: user.otpCode, otpExpire: { $gt: new Date() } },
      { $set: { password: passwordHash }, $unset: { otpCode: 1, otpExpire: 1, otpAttempts: 1 },
        $inc: { authVersion: 1 } });
    if (result.modifiedCount !== 1) return invalidOtp(res);
    await revokeUserMobileSessions(user._id);
    return res.json({ success: true, message: "Password reset successful. You can now log in." });
  } catch (err) {
    console.error("Password reset failed:", err.name);
    return res.status(500).json({ message: "Unable to reset password" });
  }
};
