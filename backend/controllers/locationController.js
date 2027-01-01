import crypto from "node:crypto";
import cacheService, { buildGlobalKey, buildTenantKey, invalidateTenantPowerAndAdminCaches } from "../services/cacheService.js";
import mongoose from "mongoose";
import Country from "../models/Location/Country.js";
import State from "../models/Location/State.js";
import LGA from "../models/Location/LGA.js";
import Ward from "../models/Location/Ward.js";
import Feeder from "../models/Location/Feeder.js";
import Coordinates from "../models/Location/Coordinates.js";
import InjectionSubstation from "../models/Location/InjectionSubstation.js";
import Company from "../models/Company.js";
import User from "../models/UserModel.js";
import Audit from "../models/Audit.js";
import { buildAreaSlug, buildAreaStableId, buildLGAStableId, slugify } from "../utils/slugGenerator.js";
import { resolveTenantIdFromUser, getDefaultCompany } from "../services/tenantResolver.js";
import { invalidatePlatformAnalyticsCache } from "../services/platformAnalyticsService.js";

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
  // Platform Owner has access across all tenants
  if (req?.user?.role === "platform-owner") {
    return {};
  }

  const companyId = await getCompanyIdFromRequest(req);
  if (companyId) {
    return { companyId };
  }

  // For unauthenticated/public master data requests (e.g., registration page)
  if (!req?.user) {
    if (req?.query?.companyId && mongoose.Types.ObjectId.isValid(req.query.companyId)) {
      return { companyId: req.query.companyId };
    }
    return {};
  }

  return { companyId: null };
}

const normalizeCountryLabel = (value) => String(value || "").trim();
const normalizeStatus = (value) => {
  const normalized = String(value || "").trim().toLowerCase();
  return ["active", "inactive", "archived"].includes(normalized) ? normalized : "active";
};

const serializeCountry = (country) => {
  if (!country) return null;
  const record = country.toObject ? country.toObject() : country;
  return {
    ...record,
    status: record.status || (record.isActive === false ? "inactive" : "active"),
    isActive: record.isActive !== false,
    code: record.code || record.countryCode || ""
  };
};

const serializeState = (state) => {
  if (!state) return null;
  const record = state.toObject ? state.toObject() : state;
  return {
    ...record,
    status: record.status || (record.isActive === false ? "inactive" : "active"),
    isActive: record.isActive !== false,
    countryName: record.countryName || (record.country && typeof record.country === "object" ? record.country.name : "")
  };
};

export const resolveAllowedStateNamesForUser = async (user, companyOverride = null) => {
  if (!user || user.role === "platform-owner") return [];
  if (!user.companyId && !companyOverride?._id) return [];

  const companyId = companyOverride?._id || user.companyId;
  const company = companyOverride || await Company.findById(companyId).select("coverageStates");
  if (!company || !Array.isArray(company.coverageStates) || company.coverageStates.length === 0) {
    return [];
  }

  const stateIdsOrNames = company.coverageStates.map(st => {
    if (!st) return "";
    if (typeof st === "string") return st.trim();
    if (st.name) return String(st.name).trim();
    return String(st).trim();
  }).filter(Boolean);

  const objectIds = stateIdsOrNames.filter(st => mongoose.Types.ObjectId.isValid(st));
  const rawNames = stateIdsOrNames.filter(st => !mongoose.Types.ObjectId.isValid(st));

  let namesFromObjectIds = [];
  if (objectIds.length > 0) {
    const statesFound = await State.find({ _id: { $in: objectIds } }).select("name").lean();
    namesFromObjectIds = statesFound.map(s => s.name);
  }

  let canonicalNames = [];
  if (rawNames.length > 0) {
    const regexList = rawNames.map(n => new RegExp(`^${n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i"));
    const statesFoundByName = await State.find({ name: { $in: regexList } }).select("name").lean();
    canonicalNames = statesFoundByName.map(s => s.name);
  }

  return [...new Set([...rawNames, ...namesFromObjectIds, ...canonicalNames])];
};

export const isStateAllowedForUser = (user, stateName, allowedStateNames = null) => {
  if (!user || user.role === "platform-owner") return true;
  if (!stateName) return false;

  const directStateName = String(stateName).trim().toLowerCase();
  if (!directStateName) return false;

  const allowedNames = (allowedStateNames || []).map(n => String(n).trim().toLowerCase());
  if (allowedNames.length === 0) {
    return false;
  }

  return allowedNames.includes(directStateName);
};

async function getCompanyStateAccess(req) {
  const user = req?.user;
  if (!user || !["super-admin", "company-super-admin"].includes(user.role)) {
    return null;
  }

  const allowedStateNames = await resolveAllowedStateNamesForUser(user);
  if (!allowedStateNames.length) {
    return { names: [], ids: [] };
  }

  const regexList = allowedStateNames.map(n => new RegExp(`^${n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i"));
  const states = await State.find({
    $or: [
      { name: { $in: allowedStateNames } },
      { name: { $in: regexList } }
    ]
  }).select("_id name").lean();

  const matchedNames = states.map((state) => state.name);
  const matchedIds = states.map((state) => state._id);

  return {
    names: [...new Set([...allowedStateNames, ...matchedNames])],
    ids: matchedIds
  };
}

async function ensureAuthorizedStateAccess(req, stateId, stateName = null) {
  const user = req?.user;
  if (!user || user.role === "platform-owner") {
    return true;
  }
  if (!["super-admin", "company-super-admin"].includes(user.role)) {
    return true;
  }

  const access = await getCompanyStateAccess(req);
  if (!access || !access.names.length) {
    return false;
  }

  if (stateId) {
    const stateDoc = await State.findById(stateId).select("name");
    if (!stateDoc) {
      return false;
    }
    return isStateAllowedForUser(user, stateDoc.name, access.names);
  }

  return isStateAllowedForUser(user, stateName, access.names);
}

export const getCountries = async (req, res) => {
  try {
    const cacheKey = buildGlobalKey("countries", "all");
    const cached = await cacheService.get(cacheKey);
    if (cached) return res.json(cached);

    const countries = await Country.find({}).sort({ name: 1 }).lean();
    const result = countries.map(serializeCountry);
    cacheService.set(cacheKey, result, 600).catch(() => {});
    res.json(result);
  } catch (error) {
    res.status(500).json({ message: error.message || "Failed to load countries" });
  }
};

export const getActiveCountries = async (req, res) => {
  try {
    const cacheKey = buildGlobalKey("countries", "active");
    const cached = await cacheService.get(cacheKey);
    if (cached) return res.json(cached);

    const countries = await Country.find({ isActive: { $ne: false }, status: { $ne: "inactive" } }).sort({ name: 1 }).lean();
    const result = countries.map(serializeCountry);
    cacheService.set(cacheKey, result, 600).catch(() => {});
    res.json(result);
  } catch (error) {
    res.status(500).json({ message: error.message || "Failed to load active countries" });
  }
};

export const createCountry = async (req, res) => {
  try {
    if (req.user?.role !== "platform-owner") {
      return res.status(403).json({ message: "Country management is restricted exclusively to the Platform Owner" });
    }

    const { name, code, isoCode, isActive = true } = req.body;
    const countryName = normalizeCountryLabel(name);
    const countryCode = String(code || countryName).trim().toUpperCase();

    if (!countryName) {
      return res.status(400).json({ message: "Country name is required" });
    }
    if (!countryCode) {
      return res.status(400).json({ message: "Country code is required" });
    }

    const existing = await Country.findOne({ $or: [{ name: countryName }, { code: countryCode }] });
    if (existing) {
      return res.status(400).json({ message: "Country with this name or code already exists" });
    }

    const country = await Country.create({
      name: countryName,
      code: countryCode,
      isoCode: String(isoCode || "").trim().toUpperCase() || undefined,
      status: normalizeStatus(isActive === false ? "inactive" : "active"),
      isActive: isActive !== false,
      isDefault: false,
      createdBy: req.user?._id || null,
      updatedBy: req.user?._id || null,
    });

    cacheService.delByPattern(buildGlobalKey("countries", "*")).catch(() => {});

    res.status(201).json({ message: "Country created successfully", country: serializeCountry(country) });
  } catch (error) {
    res.status(500).json({ message: error.message || "Failed to create country" });
  }
};

export const updateCountry = async (req, res) => {
  try {
    if (req.user?.role !== "platform-owner") {
      return res.status(403).json({ message: "Country management is restricted exclusively to the Platform Owner" });
    }
    const country = await Country.findById(req.params.id);
    if (!country) return res.status(404).json({ message: "Country not found" });

    const { name, code, isoCode, status, isActive } = req.body;
    if (name) country.name = normalizeCountryLabel(name);
    if (code) country.code = String(code).trim().toUpperCase();
    if (isoCode !== undefined) country.isoCode = String(isoCode).trim().toUpperCase() || undefined;

    const nextStatus = status ? normalizeStatus(status) : (isActive === false ? "inactive" : "active");
    country.status = nextStatus;
    country.isActive = nextStatus !== "inactive" && nextStatus !== "archived";
    country.updatedBy = req.user?._id || null;
    await country.save();

    cacheService.delByPattern(buildGlobalKey("countries", "*")).catch(() => {});

    res.json({ message: "Country updated successfully", country: serializeCountry(country) });
  } catch (error) {
    res.status(500).json({ message: error.message || "Failed to update country" });
  }
};

export const toggleCountryStatus = async (req, res) => {
  try {
    if (req.user?.role !== "platform-owner") {
      return res.status(403).json({ message: "Country management is restricted exclusively to the Platform Owner" });
    }
    const country = await Country.findById(req.params.id);
    if (!country) return res.status(404).json({ message: "Country not found" });

    const nextActive = req.body.active !== undefined ? Boolean(req.body.active) : !country.isActive;
    country.isActive = nextActive;
    country.status = nextActive ? "active" : "inactive";
    country.updatedBy = req.user?._id || null;
    await country.save();

    cacheService.delByPattern(buildGlobalKey("countries", "*")).catch(() => {});

    res.json({ message: `Country ${nextActive ? "activated" : "deactivated"} successfully`, country: serializeCountry(country) });
  } catch (error) {
    res.status(500).json({ message: error.message || "Failed to change country status" });
  }
};

export const createState = async (req, res) => {
  try {
    if (req.user?.role !== "platform-owner") {
      return res.status(403).json({ message: "State management is restricted exclusively to the Platform Owner" });
    }

    const { name, countryId, country, isActive = true } = req.body;
    const stateName = String(name || "").trim();
    if (!stateName) return res.status(400).json({ message: "State name is required" });

    const countryQuery = countryId ? { _id: countryId } : { name: normalizeCountryLabel(country) };
    const countryRecord = await Country.findOne(countryQuery);
    if (!countryRecord) {
      return res.status(400).json({ message: "A valid country is required before creating a state" });
    }

    const duplicateState = await State.findOne({ country: countryRecord._id, name: stateName });
    if (duplicateState) {
      return res.status(400).json({ message: "State already exists in this country" });
    }

    const state = await State.create({
      name: stateName,
      country: countryRecord._id,
      countryName: countryRecord.name,
      status: normalizeStatus(isActive === false ? "inactive" : "active"),
      isActive: isActive !== false,
      companyId: null,
    });

    res.status(201).json({ message: "State created successfully", state: serializeState(state) });
  } catch (error) {
    res.status(500).json({ message: error.message || "Failed to create state" });
  }
};

export const updateState = async (req, res) => {
  try {
    if (req.user?.role !== "platform-owner") {
      return res.status(403).json({ message: "State management is restricted exclusively to the Platform Owner" });
    }

    const state = await State.findById(req.params.id).populate("country");
    if (!state) return res.status(404).json({ message: "State not found" });

    const { name, countryId, isActive, status } = req.body;
    if (name) state.name = String(name).trim();
    if (countryId) {
      const countryRecord = await Country.findById(countryId);
      if (!countryRecord) return res.status(404).json({ message: "Country not found" });
      state.country = countryRecord._id;
      state.countryName = countryRecord.name;
    }

    const nextStatus = status ? normalizeStatus(status) : (isActive === false ? "inactive" : "active");
    state.status = nextStatus;
    state.isActive = nextStatus !== "inactive" && nextStatus !== "archived";
    await state.save();

    res.json({ message: "State updated successfully", state: serializeState(state) });
  } catch (error) {
    res.status(500).json({ message: error.message || "Failed to update state" });
  }
};

export const toggleStateStatus = async (req, res) => {
  try {
    if (req.user?.role !== "platform-owner") {
      return res.status(403).json({ message: "State management is restricted exclusively to the Platform Owner" });
    }

    const state = await State.findById(req.params.id).populate("country");
    if (!state) return res.status(404).json({ message: "State not found" });

    const nextActive = req.body.active !== undefined ? Boolean(req.body.active) : !state.isActive;
    state.isActive = nextActive;
    state.status = nextActive ? "active" : "inactive";
    await state.save();

    res.json({ message: `State ${nextActive ? "activated" : "deactivated"} successfully`, state: serializeState(state) });
  } catch (error) {
    res.status(500).json({ message: error.message || "Failed to change state status" });
  }
};

export const getStates = async (req, res) => {
  try {
    const { countryId, country, activeOnly } = req.query;
    const query = {};
    const companyStateAccess = await getCompanyStateAccess(req);

    if (countryId) {
      query.country = countryId;
    } else if (country) {
      const countryRecord = await Country.findOne({ name: String(country).trim() });
      if (countryRecord) query.country = countryRecord._id;
    }

    if (companyStateAccess !== null) {
      query.name = { $in: companyStateAccess.names };
    }

    if (activeOnly !== undefined) {
      query.isActive = { $ne: false };
      query.status = { $ne: "inactive" };
    }

    const states = await State.find(query).populate("country").sort({ name: 1 }).lean();
    res.json(states.map(serializeState));
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

export const getActiveStates = async (req, res) => {
  try {
    const { countryId, country } = req.query;
    const companyStateAccess = await getCompanyStateAccess(req);
    const query = { isActive: { $ne: false }, status: { $ne: "inactive" } };

    if (countryId) {
      query.country = countryId;
    } else if (country) {
      const countryRecord = await Country.findOne({ name: String(country).trim() });
      if (countryRecord) query.country = countryRecord._id;
    }

    if (companyStateAccess !== null) {
      query.name = { $in: companyStateAccess.names };
    }

    const states = await State.find(query).populate("country").sort({ name: 1 }).lean();
    res.json(states.map(serializeState));
  } catch (error) {
    res.status(500).json({ message: error.message || "Failed to load active states" });
  }
};

// @desc    Create a new LGA
// @route   POST /api/location/lga
// @access  Private/Super-Admin
export const createLGA = async (req, res) => {
  try {
    const { name, stateId } = req.body;
    const lgaName = String(name).trim();

    const state = await State.findById(stateId);
    if (!state) {
      return res.status(404).json({ message: "State not found" });
    }

    const isAuthorized = await ensureAuthorizedStateAccess(req, stateId, state.name);
    if (!isAuthorized) {
      return res.status(403).json({ message: "You are not authorized to create LGAs in this state." });
    }

    const existingLGA = await LGA.findOne({ name: lgaName, state: stateId });
    if (existingLGA) {
      return res.status(400).json({ message: "LGA already exists in this state" });
    }

    const slug = slugify(lgaName);
    const lgaId = buildLGAStableId(state.name, lgaName);
    const companyId = await getCompanyIdFromRequest(req);

    const lga = await LGA.create({
      name: lgaName,
      id: lgaId,
      lgaId,
      slug,
      state: stateId,
      status: "active",
      isActive: true,
      companyId
    });

    res.status(201).json({
      message: "LGA created successfully",
      lga
    });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// @desc    Create a new Ward
// @route   POST /api/location/ward
// @access  Private/Super-Admin
export const createWard = async (req, res) => {
  try {
    const { name, lgaId, aliases = [], coordinates = null, latitude = null, longitude = null, isUrban = true } = req.body;
    const normalizedName = String(name).trim();

    const lga = await LGA.findById(lgaId).populate('state');
    if (!lga) {
      return res.status(404).json({ message: "LGA not found" });
    }

    const state = lga.state;
    if (!state) {
      return res.status(400).json({ message: "LGA does not have a state reference" });
    }

    const isAuthorized = await ensureAuthorizedStateAccess(req, state._id, state.name);
    if (!isAuthorized) {
      return res.status(403).json({ message: "You are not authorized to create wards in this state." });
    }

    const existingWard = await Ward.findOne({ name: normalizedName, lga: lga._id });
    if (existingWard) {
      return res.status(400).json({ message: "Ward already exists in this LGA" });
    }

    const baseSlug = buildAreaSlug(normalizedName);
    let slug = baseSlug;
    let suffix = 1;
    while (await Ward.findOne({ lga: lga._id, slug })) {
      slug = `${baseSlug}-${suffix}`;
      suffix += 1;
    }

    const areaId = buildAreaStableId(state.name, lga.name, normalizedName);
    const companyId = await getCompanyIdFromRequest(req);

    const ward = await Ward.create({
      id: areaId,
      name: normalizedName,
      wardName: normalizedName,
      areaId,
      slug,
      lga: lga._id,
      lgaId: lga.lgaId || buildLGAStableId(state.name, lga.name),
      lgaName: lga.name,
      state: state._id,
      country: state.countryName || "Nigeria",
      aliases: Array.isArray(aliases) ? aliases.map(a => String(a).trim()).filter(Boolean) : [],
      latitude,
      longitude,
      coordinates,
      isUrban,
      status: "active",
      feederIds: [],
      companyId
    });

    res.status(201).json({
      message: "Ward created successfully",
      ward
    });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// @desc    Create a new Feeder
// @route   POST /api/location/feeder
// @access  Private/Admin
export const createFeeder = async (req, res) => {
  try {
    const { name, wardId, wardIds } = req.body;
    
    // De-duplicate incoming ward IDs
    const targetWardIds = [...new Set(wardIds || (wardId ? [wardId] : []))];
    
    if (targetWardIds.length === 0) {
        return res.status(400).json({ message: "At least one Ward ID is required" });
    }

    const companyId = await getCompanyIdFromRequest(req);
    // Build query with tenant filter if needed
    const existingQuery = { 
        name: { $regex: new RegExp(`^${name.trim()}$`, "i") },
        ...(companyId ? { companyId } : {})
    };

    // Check for existing feeder name (case-insensitive and trimmed)
    let feeder = await Feeder.findOne(existingQuery);
    
    if (feeder && feeder.isActive !== false) {
        return res.status(400).json({ message: "Feeder with this name already exists and is active" });
    }

    // Prevent duplicate wards across active feeders (within same tenant)
    const query = { isActive: { $ne: false }, wards: { $in: targetWardIds }, ...(companyId ? { companyId } : {}) };
    if (feeder) query._id = { $ne: feeder._id };

    const existingAssignments = await Feeder.find(query).populate('wards');

    if (existingAssignments.length > 0) {
        const duplicateWards = existingAssignments.flatMap(f => 
            f.wards.filter(w => targetWardIds.includes(w._id.toString()))
        );
        const duplicateWardNames = [...new Set(duplicateWards.map(w => w.name))].join(', ');
        
        return res.status(400).json({ 
            message: `The following wards are already assigned to a feeder: ${duplicateWardNames}` 
        });
    }

    if (feeder) {
        // Reactivate and update
        feeder.isActive = true;
        feeder.wards = targetWardIds;
        feeder.companyId = companyId;
        await feeder.save();
        try {
          await invalidateTenantPowerAndAdminCaches(companyId, [feeder._id]);
        } catch (cErr) {}
        return res.json({ message: "Feeder reactivated successfully", feeder });
    }

    feeder = await Feeder.create({ name, wards: targetWardIds, companyId });
    try {
      await invalidateTenantPowerAndAdminCaches(companyId, [feeder._id]);
    } catch (cErr) {}
    res.status(201).json({
      message: "Feeder created successfully",
      feeder
    });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};
// @desc    Get LGAs (optionally filtered by state)
// @route   GET /api/location/lgas
// @access  Public
export const getLGAs = async (req, res) => {
  try {
    const { stateId } = req.query;
    const companyStateAccess = await getCompanyStateAccess(req);
    const tenantQuery = companyStateAccess && companyStateAccess.names.length > 0 ? {} : await buildTenantQuery(req);
    const query = { isActive: { $ne: false }, ...tenantQuery };

    if (companyStateAccess && companyStateAccess.names.length > 0) {
      const stateIds = companyStateAccess.ids;
      query.state = { $in: stateIds };
    }

    if (stateId) {
      query.state = stateId;
      if (companyStateAccess && companyStateAccess.names.length > 0) {
        const stateDoc = await State.findById(stateId).select("name");
        if (!stateDoc || !isStateAllowedForUser(req.user, stateDoc.name, companyStateAccess.names)) {
          return res.status(403).json({ message: "You are not authorized to view LGAs in this state." });
        }
      }
    }
    
    const lgas = await LGA.find(query).populate("state").sort({ name: 1 });
    res.json(lgas);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// @desc    Get Wards (optionally filtered by LGA)
// @route   GET /api/location/wards
// @access  Public
export const getWards = async (req, res) => {
  try {
    const { lgaId, lgaIds, q } = req.query;
    const tenantQuery = await buildTenantQuery(req);
    const query = { isActive: { $ne: false }, ...tenantQuery };
    
    if (lgaId) {
      query.lga = lgaId;
    } else if (lgaIds) {
      // Support multiple LGAs: ?lgaIds=id1,id2,id3
      const ids = lgaIds.split(',').filter(id => id.trim());
      if (ids.length > 0) {
        query.lga = { $in: ids };
      }
    }

    if (q && String(q).trim().length > 0) {
      const escaped = String(q).trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const regex = new RegExp(escaped, "i");
      query.$or = [
        { name: regex },
        { wardName: regex },
        { slug: regex },
        { areaId: regex },
        { aliases: regex }
      ];
    }
    
    const wards = await Ward.find(query)
      .populate({
        path: 'lga',
        populate: { path: 'state' }
      })
      .sort({ name: 1 });
    
    // Fetch coordinates from Coordinates collection matching communityIds (ward.id)
    // CRITICAL: Apply tenant filtering to prevent cross-tenant data leakage
    const communityIds = wards.map(w => w.id).filter(Boolean);
    const coordsFilter = { communityId: { $in: communityIds } };
    
    // Only filter by companyId if user is not platform owner
    if (req.user?.role !== 'platform-owner') {
      if (req.user?.companyId) {
        coordsFilter.companyId = req.user.companyId;
      } else {
        coordsFilter.companyId = null;
      }
    }
    
    const coordsList = await Coordinates.find(coordsFilter);
    
    // Map of communityId -> Coordinate document
    const coordsMap = new Map();
    for (const c of coordsList) {
      coordsMap.set(c.communityId, c);
    }
    
    // Map wards to overlay coordinates from the Coordinates collection
    const wardsWithCoords = wards.map(w => {
      const coord = coordsMap.get(w.id);
      const wardObj = w.toObject();
      if (coord) {
        wardObj.latitude = coord.latitude;
        wardObj.longitude = coord.longitude;
        wardObj.coordinates = {
          latitude: coord.latitude,
          longitude: coord.longitude
        };
      } else {
        // Explicitly set to null if not found in Coordinates collection
        wardObj.latitude = null;
        wardObj.longitude = null;
        wardObj.coordinates = null;
      }
      return wardObj;
    });

    res.json(wardsWithCoords);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// @desc    Search locations with fuzzy matching across wards and LGAs
// @route   GET /api/location/search
// @access  Public
export const searchLocations = async (req, res) => {
  try {
    const { q, stateName } = req.query;
    if (!q || !String(q).trim()) {
      return res.status(400).json({ message: "Query parameter q is required" });
    }

    let stateFilter = {};
    if (stateName) {
      const state = await State.findOne({ name: stateName });
      if (!state) {
        return res.status(404).json({ message: `State '${stateName}' not found` });
      }
      stateFilter.state = state._id;
    } else if (req.user?.companyId) {
      // Filter by the user's company's coverage states if no state parameter is provided
      const company = await Company.findById(req.user.companyId).select('coverageStates');
      if (company && Array.isArray(company.coverageStates) && company.coverageStates.length > 0) {
        const stateDocs = await State.find({
          $or: [
            { _id: { $in: company.coverageStates } },
            { name: { $in: company.coverageStates } }
          ]
        }).select('_id');
        if (stateDocs.length > 0) {
          stateFilter.state = { $in: stateDocs.map(s => s._id) };
        }
      }
    }

    const escaped = String(q).trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const regex = new RegExp(escaped, "i");

    const [wards, lgas] = await Promise.all([
      Ward.find({
        isActive: { $ne: false },
        ...stateFilter,
        $or: [
          { name: regex },
          { wardName: regex },
          { slug: regex },
          { areaId: regex },
          { aliases: regex }
        ]
      }).populate('lga').limit(50),
      LGA.find({
        ...stateFilter,
        isActive: { $ne: false },
        $or: [
          { name: regex },
          { slug: regex },
          { lgaId: regex }
        ]
      }).limit(20)
    ]);

    res.json({
      query: q,
      wards,
      lgas
    });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

export const getFeeders = async (req, res) => {
  try {
    const role = req.user?.role || "public";
    const detailed = ["super-admin", "admin", "regional-admin", "platform-owner", "company-super-admin"].includes(role);
    const tenantQuery = await buildTenantQuery(req);
    const baseFilter = { isActive: { $ne: false }, status: { $nin: ["archived", "inactive"] }, ...tenantQuery };
    const rawWards = req.query?.wardIds;
    let wards = [];
    if (rawWards !== undefined && rawWards !== "") {
      if (typeof rawWards !== "string" || rawWards.length > 2500) return res.status(400).json({ message: "Invalid ward filter" });
      wards = [...new Set(rawWards.split(",").map(x => x.trim()).filter(Boolean))].sort();
      if (wards.length > 100 || wards.some(x => !mongoose.Types.ObjectId.isValid(x))) return res.status(400).json({ message: "Invalid ward filter" });
      if (wards.length) baseFilter.$or = [{ wards: { $in: wards } }, { wardIds: { $in: wards } }, { ward: { $in: wards } }, { communityIds: { $in: wards } }];
    }
    let assigned = [];
    if (["admin","regional-admin"].includes(role)) {
      assigned = (req.user.assignedFeeders || []).map(x => String(x?._id || x)).filter(x => mongoose.Types.ObjectId.isValid(x)).sort();
      baseFilter._id = { $in: assigned };
    }
    if (req.user && role !== "platform-owner" && !tenantQuery.companyId) return res.json([]);
    const scope = tenantQuery.companyId ? String(tenantQuery.companyId) : role === "public" ? "public" : "platform";
    const fingerprint = crypto.createHash("sha256").update(JSON.stringify([role, detailed, wards, assigned])).digest("hex");
    const cacheKey = buildTenantKey(scope, "location", "feeders-v2", fingerprint);
    const cached = await cacheService.get(cacheKey);
    if (Array.isArray(cached)) return res.json(cached);
    const query = Feeder.find(baseFilter);
    if (detailed) query.select("+injectionSubstation");
    else query.select("name displayName band voltageLevel color wards wardIds ward communityIds lgaId coordinates isActive status companyId");
    const feeders = await query.populate({ path: "wards", select: "name lga", populate: { path: "lga", select: "name state",
      populate: { path: "state", select: "name" } } }).sort({ name: 1, _id: 1 }).lean();
    cacheService.set(cacheKey, feeders, 120).catch(() => {});
    return res.json(feeders);
  } catch (error) {
    console.error("Feeder catalog failed:", error.name);
    return res.status(500).json({ message: "Unable to load feeders" });
  }
};

// @desc    Get all locations hierarchy (Legacy/Legacy Bulk)
// @route   GET /api/location/all
// @access  Public
export const getAllLocations = async (req, res) => {
  try {
    const companyStateAccess = await getCompanyStateAccess(req);
    const tenantQuery = companyStateAccess && companyStateAccess.names.length > 0 ? {} : await buildTenantQuery(req);
    const isPlatformOwner = !req.user || req.user.role === "platform-owner";

    // Determine state filter based on companyStateAccess
    let stateFilter = {};
    let lgaStateFilter = {};
    if (!isPlatformOwner) {
      if (companyStateAccess && companyStateAccess.names && companyStateAccess.names.length > 0) {
        stateFilter = { name: { $in: companyStateAccess.names } };
        if (companyStateAccess.ids && companyStateAccess.ids.length > 0) {
          lgaStateFilter = { state: { $in: companyStateAccess.ids } };
        } else {
          // Find matching state IDs by name
          const matchedStates = await State.find({ name: { $in: companyStateAccess.names } }).select("_id").lean();
          const matchedIds = matchedStates.map(s => s._id);
          lgaStateFilter = { state: { $in: matchedIds } };
        }
      } else {
        // Non-platform-owner user with no coverage states assigned gets empty set
        stateFilter = { _id: null };
        lgaStateFilter = { state: null };
      }
    }

    const [countries, states, lgas, wards, feeders] = await Promise.all([
      Country.find({ isActive: { $ne: false }, status: { $ne: "inactive" } }).sort({ name: 1 }).select("-__v").lean(),
      State.find({ isActive: { $ne: false }, ...tenantQuery, ...stateFilter }).sort({ name: 1 }).select("-__v").lean(),
      LGA.find({ isActive: { $ne: false }, ...tenantQuery, ...lgaStateFilter }).populate({ path: "state", select: "-__v" }).sort({ name: 1 }).select("-__v").lean(),
      Ward.find({ isActive: { $ne: false }, ...tenantQuery, ...lgaStateFilter }).populate({
          path: 'lga',
          populate: { path: 'state', select: "-__v" },
          select: "-__v"
      }).sort({ name: 1 }).select("-__v").lean(),
      Feeder.find({ isActive: { $ne: false }, ...tenantQuery }).populate({
          path: 'wards',
          populate: {
              path: 'lga',
              populate: { path: 'state', select: "-__v" },
              select: "-__v"
          },
          select: "-__v"
      }).sort({ name: 1 }).select("-__v").lean()
    ]);

    res.json({
      countries: countries.filter(c => c.isActive !== false),
      states: states.filter(s => s.isActive !== false),
      lgas: lgas.filter(l => l.isActive !== false && l.state && l.state.isActive !== false),
      wards: wards.filter(w => w.isActive !== false && w.lga && w.lga.isActive !== false && w.lga.state && w.lga.state.isActive !== false),
      feeders: feeders.filter(f => f.isActive !== false)
    });
  } catch (error) {
    console.error("[LocationController] getAllLocations Error:", error);
    res.status(500).json({ message: "Error fetching location hierarchy", error: error.message });
  }
};

// @desc    Inspect Country Dependencies
// @route   GET /api/location/countries/:id/dependencies
// @access  Private/Platform-Owner
export const getCountryDependencies = async (req, res) => {
  try {
    if (req.user?.role !== "platform-owner") {
      return res.status(403).json({ message: "Country management is restricted exclusively to the Platform Owner" });
    }
    const country = await Country.findById(req.params.id);
    if (!country) return res.status(404).json({ message: "Country not found" });

    const [states, companies] = await Promise.all([
      State.countDocuments({ country: req.params.id, isActive: { $ne: false }, status: { $ne: "inactive" } }),
      Company.countDocuments({
        $or: [
          { country: country.name },
          { "headquarters.country": country.name }
        ],
        status: { $ne: "archived" }
      })
    ]);

    res.json({
      success: true,
      data: {
        country: { _id: country._id, name: country.name, code: country.code },
        dependencies: { states, companies, total: states + companies }
      }
    });
  } catch (error) {
    res.status(500).json({ message: error.message || "Failed to inspect country dependencies" });
  }
};

// @desc    Delete a Country
// @route   DELETE /api/location/countries/:id
// @access  Private/Platform-Owner
export const deleteCountry = async (req, res) => {
  try {
    if (req.user?.role !== "platform-owner") {
      return res.status(403).json({ message: "Country management is restricted exclusively to the Platform Owner" });
    }
    const country = await Country.findById(req.params.id);
    if (!country) return res.status(404).json({ message: "Country not found" });

    const [linkedStates, linkedCompanies] = await Promise.all([
      State.countDocuments({ country: req.params.id, isActive: { $ne: false }, status: { $ne: "inactive" } }),
      Company.countDocuments({
        $or: [
          { country: country.name },
          { "headquarters.country": country.name }
        ],
        status: { $ne: "archived" }
      })
    ]);

    if (linkedStates > 0 || linkedCompanies > 0) {
      return res.status(400).json({
        code: "COUNTRY_HAS_DEPENDENCIES",
        dependencies: { states: linkedStates, companies: linkedCompanies },
        message: `Cannot delete country '${country.name}' because it has ${linkedStates} active state(s) and ${linkedCompanies} company reference(s).`
      });
    }

    country.isActive = false;
    country.status = "inactive";
    await country.save();

    await Audit.create({
      auditId: `AUD-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      actionType: "infrastructure-delete",
      performedBy: req.user._id,
      userRole: req.user.role,
      action: "Country Deactivated",
      description: `Deactivated country ${country.name} (${country.code || "N/A"})`,
      resourceType: "country",
      resourceId: country._id,
      resourceName: country.name,
      result: "success",
      sourceIP: req.ip
    }).catch((err) => console.error("[Location Controller] Audit log failed:", err.message));

    invalidatePlatformAnalyticsCache();
    cacheService.delByPattern(buildGlobalKey("countries", "*")).catch(() => {});

    res.json({ success: true, message: "Country removed successfully" });
  } catch (error) {
    res.status(500).json({ message: error.message || "Failed to delete country" });
  }
};

// @desc    Inspect State Dependencies
// @route   GET /api/location/states/:id/dependencies
// @access  Private/Platform-Owner
export const getStateDependencies = async (req, res) => {
  try {
    if (req.user?.role !== "platform-owner") {
      return res.status(403).json({ message: "State management is restricted exclusively to the Platform Owner" });
    }
    const state = await State.findById(req.params.id);
    if (!state) return res.status(404).json({ message: "State not found" });

    const [lgas, companies, users] = await Promise.all([
      LGA.countDocuments({ state: req.params.id }),
      Company.countDocuments({
        $or: [
          { coverageStates: state.name },
          { "headquarters.state": state.name }
        ],
        status: { $ne: "archived" }
      }),
      User.countDocuments({ state: state.name })
    ]);

    res.json({
      success: true,
      data: {
        state: { _id: state._id, name: state.name },
        dependencies: { lgas, companies, users, total: lgas + companies + users }
      }
    });
  } catch (error) {
    res.status(500).json({ message: error.message || "Failed to inspect state dependencies" });
  }
};

// @desc    Delete a State
// @route   DELETE /api/location/state/:id
// @access  Private/Platform-Owner
export const deleteState = async (req, res) => {
  try {
    if (req.user?.role !== "platform-owner") {
      return res.status(403).json({ message: "State management is restricted exclusively to the Platform Owner" });
    }
    const state = await State.findById(req.params.id);
    if (!state) return res.status(404).json({ message: "State not found" });

    const [linkedLGAs, linkedCompanies, linkedUsers] = await Promise.all([
      LGA.countDocuments({ state: req.params.id }),
      Company.countDocuments({
        $or: [
          { coverageStates: state.name },
          { "headquarters.state": state.name }
        ],
        status: { $ne: "archived" }
      }),
      User.countDocuments({ state: state.name })
    ]);

    if (linkedLGAs > 0 || linkedCompanies > 0 || linkedUsers > 0) {
      return res.status(400).json({
        code: "STATE_HAS_DEPENDENCIES",
        dependencies: { lgas: linkedLGAs, companies: linkedCompanies, users: linkedUsers },
        message: `Cannot delete state '${state.name}': ${linkedLGAs} LGA(s), ${linkedCompanies} company coverage/HQ reference(s), and ${linkedUsers} user(s) depend on it.`
      });
    }

    state.isActive = false;
    state.status = "inactive";
    await state.save();

    await Audit.create({
      auditId: `AUD-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      actionType: "infrastructure-delete",
      performedBy: req.user._id,
      userRole: req.user.role,
      action: "State Deactivated",
      description: `Deactivated state ${state.name}`,
      resourceType: "state",
      resourceId: state._id,
      resourceName: state.name,
      result: "success",
      sourceIP: req.ip
    }).catch((err) => console.error("[Location Controller] Audit log failed:", err.message));

    invalidatePlatformAnalyticsCache();
    cacheService.delByPattern(buildGlobalKey("states", "*")).catch(() => {});

    res.json({ success: true, message: "State removed successfully" });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// @desc    Delete an LGA
// @route   DELETE /api/location/lga/:id
// @desc    Update an LGA
// @route   PUT /api/location/lga/:id
// @access  Private/Super-Admin
export const updateLGA = async (req, res) => {
  try {
    const { name, status } = req.body;
    const lga = await LGA.findById(req.params.id);
    if (!lga) return res.status(404).json({ message: "LGA not found" });

    // Tenant isolation check
    const companyId = await getCompanyIdFromRequest(req);
    if (req.user?.role !== "platform-owner") {
      if (!companyId || !lga.companyId || lga.companyId.toString() !== companyId.toString()) {
        return res.status(403).json({ message: "You are not authorized to edit LGAs belonging to another company" });
      }
    }

    if (name) {
      const normalizedName = String(name).trim();
      if (!normalizedName) {
        return res.status(400).json({ message: "LGA name cannot be empty" });
      }

      // Check for duplicate in the same state within the same company
      const duplicateQuery = {
        _id: { $ne: req.params.id },
        state: lga.state,
        name: { $regex: new RegExp(`^${normalizedName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i") }
      };
      if (lga.companyId) {
        duplicateQuery.companyId = lga.companyId;
      }

      const existingLga = await LGA.findOne(duplicateQuery);
      if (existingLga) {
        return res.status(400).json({ message: "Another LGA with this name already exists in this state" });
      }

      lga.name = normalizedName;
      lga.slug = slugify(normalizedName);
    }

    if (status !== undefined) {
      lga.status = status;
      lga.isActive = status !== "inactive";
    }

    await lga.save();
    const populatedLGA = await LGA.findById(lga._id).populate("state");
    res.json({ message: "LGA updated successfully", lga: populatedLGA });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// @desc    Delete an LGA (soft-delete / archive)
// @route   DELETE /api/location/lga/:id
// @access  Private/Super-Admin
export const deleteLGA = async (req, res) => {
  try {
    const lga = await LGA.findById(req.params.id);
    if (!lga) return res.status(404).json({ message: "LGA not found" });

    // Tenant isolation check
    const companyId = await getCompanyIdFromRequest(req);
    if (req.user?.role !== "platform-owner") {
      if (!companyId || !lga.companyId || lga.companyId.toString() !== companyId.toString()) {
        return res.status(403).json({ message: "You are not authorized to delete LGAs belonging to another company" });
      }
    }

    // Dependency Check 1: Active Wards
    const linkedWards = await Ward.countDocuments({ lga: req.params.id, isActive: { $ne: false } });
    if (linkedWards > 0) {
      return res.status(400).json({ message: `Cannot delete LGA "${lga.name}": ${linkedWards} active ward(s) depend on this LGA.` });
    }

    // Dependency Check 2: Linked Feeders
    const linkedFeeders = await Feeder.countDocuments({ lgaId: req.params.id, isActive: { $ne: false } });
    if (linkedFeeders > 0) {
      return res.status(400).json({ message: `Cannot delete LGA "${lga.name}": ${linkedFeeders} active feeder(s) are linked to this LGA.` });
    }

    // Dependency Check 3: Registered Users
    const User = mongoose.model("User");
    const userQuery = { lga: lga.name };
    if (lga.companyId) userQuery.companyId = lga.companyId;
    const linkedUsers = await User.countDocuments(userQuery);
    if (linkedUsers > 0) {
      return res.status(400).json({ message: `Cannot delete LGA "${lga.name}": ${linkedUsers} registered user(s) are assigned to this LGA.` });
    }

    lga.isActive = false;
    lga.status = "inactive";
    await lga.save();
    res.json({ message: "LGA archived successfully" });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// @desc    Delete a Ward
// @route   DELETE /api/location/ward/:id
// @access  Private/Super-Admin
export const deleteWard = async (req, res) => {
  try {
    const ward = await Ward.findById(req.params.id);
    if (!ward) return res.status(404).json({ message: "Ward not found" });

    // Check if Feeders are linked to this Ward
    const linkedFeeders = await Feeder.countDocuments({ wards: req.params.id });

    if (linkedFeeders > 0) {
      return res.status(400).json({ message: "Cannot delete ward with linked Feeders" });
    }

    ward.isActive = false;
    await ward.save();
    res.json({ message: "Ward removed successfully" });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// @desc    Delete a Feeder (soft-delete / archive)
// @route   DELETE /api/location/feeder/:id
// @access  Private/Super-Admin
export const deleteFeeder = async (req, res) => {
  try {
    const feeder = await Feeder.findById(req.params.id);
    if (!feeder) return res.status(404).json({ message: "Feeder not found" });

    // Tenant isolation check
    const companyId = await getCompanyIdFromRequest(req);
    if (req.user?.role !== "platform-owner") {
      if (!companyId || !feeder.companyId || feeder.companyId.toString() !== companyId.toString()) {
        return res.status(403).json({ message: "You are not authorized to delete feeders belonging to another company" });
      }
    }

    // Dependency Check 1: Assigned Administrators
    const User = mongoose.model("User");
    const assignedAdmins = await User.countDocuments({ assignedFeeders: req.params.id });
    if (assignedAdmins > 0) {
      return res.status(400).json({ message: `Cannot delete feeder "${feeder.name}": It has ${assignedAdmins} assigned administrator(s). Reassign them first.` });
    }

    // Dependency Check 2: Connected Users
    const userQuery = { feeder: feeder.name };
    if (feeder.companyId) userQuery.companyId = feeder.companyId;
    const connectedUsers = await User.countDocuments(userQuery);
    if (connectedUsers > 0) {
      return res.status(400).json({ message: `Cannot delete feeder "${feeder.name}": ${connectedUsers} registered user(s) receive power updates on this feeder.` });
    }

    // Dependency Check 3: Active Community Reports
    const Report = mongoose.model("Report");
    const reportQuery = { feeder: feeder.name, status: "Pending" };
    if (feeder.companyId) reportQuery.companyId = feeder.companyId;
    const pendingReports = await Report.countDocuments(reportQuery);
    if (pendingReports > 0) {
      return res.status(400).json({ message: `Cannot delete feeder "${feeder.name}": There are ${pendingReports} pending community report(s) referencing this feeder.` });
    }

    feeder.isActive = false;
    feeder.status = "inactive";
    await feeder.save();

    // Invalidate caches
    try {
      await invalidateTenantPowerAndAdminCaches(feeder.companyId, [feeder._id]);
    } catch (cErr) {}

    res.json({ message: "Feeder archived successfully" });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};
// @desc    Create a new Injection Substation
// @route   POST /api/location/injection-substation
// @access  Private/Super-Admin
export const createInjectionSubstation = async (req, res) => {
  try {
    const { name, code, description, status, latitude, longitude } = req.body;
    const normalizedName = String(name).trim();

    if (!normalizedName) {
      return res.status(400).json({ message: "Name is required" });
    }

    const companyId = await getCompanyIdFromRequest(req);
    const existingQuery = { 
        name: normalizedName,
        ...(companyId ? { companyId } : {})
    };
    const existingSubstation = await InjectionSubstation.findOne(existingQuery);
    if (existingSubstation) {
      return res.status(400).json({ message: "Injection Substation with this name already exists" });
    }

    const slug = slugify(normalizedName);

    const substation = await InjectionSubstation.create({
      name: normalizedName,
      slug,
      code: code ? String(code).trim() : undefined,
      description: description ? String(description).trim() : undefined,
      status: status || "active",
      latitude: latitude ? Number(latitude) : undefined,
      longitude: longitude ? Number(longitude) : undefined,
      companyId
    });

    try {
      await invalidateTenantPowerAndAdminCaches(companyId);
    } catch (cErr) {}

    res.status(201).json({
      message: "Injection Substation created successfully",
      injectionSubstation: substation
    });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// @desc    Get all Injection Substations
// @route   GET /api/location/injection-substations
// @access  Public
export const getInjectionSubstations = async (req, res) => {
  try {
    const tenantQuery = await buildTenantQuery(req);
    const substations = await InjectionSubstation.find({ status: { $ne: "inactive" }, ...tenantQuery }).sort({ name: 1 });
    res.json(substations);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// @desc    Update an Injection Substation
// @route   PUT /api/location/injection-substation/:id
// @access  Private/Super-Admin
export const updateInjectionSubstation = async (req, res) => {
  try {
    const { name, code, description, status, voltage, latitude, longitude } = req.body;
    const substation = await InjectionSubstation.findById(req.params.id);
    if (!substation) return res.status(404).json({ message: "Injection Substation not found" });

    // Tenant isolation check
    const companyId = await getCompanyIdFromRequest(req);
    if (req.user?.role !== "platform-owner") {
      if (!companyId || !substation.companyId || substation.companyId.toString() !== companyId.toString()) {
        return res.status(403).json({ message: "You are not authorized to edit injection substations belonging to another company" });
      }
    }

    if (name) {
      const normalizedName = String(name).trim();
      const duplicateQuery = { 
        _id: { $ne: req.params.id }, 
        name: { $regex: new RegExp(`^${normalizedName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i") }
      };
      if (substation.companyId) {
        duplicateQuery.companyId = substation.companyId;
      }
      const existingSubstation = await InjectionSubstation.findOne(duplicateQuery);
      if (existingSubstation) {
        return res.status(400).json({ message: "Another Injection Substation with this name already exists" });
      }
      substation.name = normalizedName;
      substation.slug = slugify(normalizedName);
    }

    if (code !== undefined) substation.code = code ? String(code).trim() : undefined;
    if (description !== undefined) substation.description = description ? String(description).trim() : undefined;
    if (voltage !== undefined) substation.voltage = voltage ? String(voltage).trim() : undefined;
    if (status !== undefined) substation.status = status;
    if (latitude !== undefined) substation.latitude = latitude !== "" && latitude !== null ? Number(latitude) : undefined;
    if (longitude !== undefined) substation.longitude = longitude !== "" && longitude !== null ? Number(longitude) : undefined;

    await substation.save();

    // Invalidate substation cache
    try {
      await invalidateTenantPowerAndAdminCaches(substation.companyId);
    } catch (cErr) {}

    res.json({
      message: "Injection Substation updated successfully",
      injectionSubstation: substation
    });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// @desc    Delete an Injection Substation (soft-delete / archive)
// @route   DELETE /api/location/injection-substation/:id
// @access  Private/Super-Admin
export const deleteInjectionSubstation = async (req, res) => {
  try {
    const substation = await InjectionSubstation.findById(req.params.id);
    if (!substation) return res.status(404).json({ message: "Injection Substation not found" });

    // Tenant isolation check
    const companyId = await getCompanyIdFromRequest(req);
    if (req.user?.role !== "platform-owner") {
      if (!companyId || !substation.companyId || substation.companyId.toString() !== companyId.toString()) {
        return res.status(403).json({ message: "You are not authorized to delete injection substations belonging to another company" });
      }
    }

    // Check if active feeders are linked to this substation
    const linkedFeeders = await Feeder.countDocuments({ injectionSubstationId: req.params.id, isActive: { $ne: false } });
    if (linkedFeeders > 0) {
      return res.status(400).json({ message: `Cannot delete Injection Substation "${substation.name}": ${linkedFeeders} active feeder(s) are linked to it. Unlink or reassign them first.` });
    }

    substation.status = "inactive";
    await substation.save();

    // Invalidate cache
    try {
      await invalidateTenantPowerAndAdminCaches(substation.companyId);
    } catch (cErr) {}

    res.json({ message: "Injection Substation archived successfully" });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// @desc    Update a Feeder (Add/Remove Wards, rename, link substation)
// @route   PUT /api/location/feeder/:id
// @access  Private/Super-Admin
export const updateFeeder = async (req, res) => {
  try {
    const { name, wardIds, removeWardId, injectionSubstationId, band, voltageLevel, color } = req.body;
    const feeder = await Feeder.findById(req.params.id);
    if (!feeder) return res.status(404).json({ message: "Feeder not found" });

    // Tenant isolation check
    const companyId = await getCompanyIdFromRequest(req);
    if (req.user?.role !== "platform-owner") {
      if (!companyId || !feeder.companyId || feeder.companyId.toString() !== companyId.toString()) {
        return res.status(403).json({ message: "You are not authorized to edit feeders belonging to another company" });
      }
    }

    if (injectionSubstationId !== undefined) {
      if (injectionSubstationId) {
        const sub = await InjectionSubstation.findById(injectionSubstationId);
        if (!sub) {
          return res.status(400).json({ message: "Injection Substation not found" });
        }
        if (req.user?.role !== "platform-owner" && sub.companyId && companyId && sub.companyId.toString() !== companyId.toString()) {
          return res.status(403).json({ message: "Cannot link to an Injection Substation belonging to another company" });
        }
        feeder.injectionSubstationId = injectionSubstationId;
      } else {
        feeder.injectionSubstationId = null;
      }
    }

    if (band !== undefined) feeder.band = band;
    if (voltageLevel !== undefined) feeder.voltageLevel = voltageLevel;
    if (color !== undefined) feeder.color = color;

    if (name) {
      const normalizedName = name.trim();
      const duplicateQuery = { 
        _id: { $ne: req.params.id },
        name: { $regex: new RegExp(`^${normalizedName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i") }
      };
      if (feeder.companyId) {
        duplicateQuery.companyId = feeder.companyId;
      }
      const existingFeeder = await Feeder.findOne(duplicateQuery);
      if (existingFeeder) {
        return res.status(400).json({ message: "Another feeder with this name already exists" });
      }
      feeder.name = normalizedName;
    }

    // Add/Merge wards
    if (wardIds && Array.isArray(wardIds)) {
        const newWardIds = [...new Set(wardIds)];

        // Automatically remove these wards from any other feeders in this company first
        const pullQuery = { _id: { $ne: feeder._id }, isActive: { $ne: false } };
        if (feeder.companyId) pullQuery.companyId = feeder.companyId;
        await Feeder.updateMany(
          pullQuery,
          { $pull: { wards: { $in: newWardIds } } }
        );

        feeder.wards = newWardIds;
    }

    // Remove specific ward
    if (removeWardId) {
        feeder.wards = feeder.wards.filter(w => w.toString() !== removeWardId);
    }

    await feeder.save();
    
    // Invalidate caches
    try {
      await invalidateTenantPowerAndAdminCaches(feeder.companyId, [feeder._id]);
    } catch (cErr) {}

    // Populating for consistent return
    const updatedFeeder = await Feeder.findById(feeder._id).populate({
        path: 'wards',
        populate: {
            path: 'lga',
            populate: { path: 'state' }
        }
    });

    res.json({
      message: "Feeder updated successfully",
      feeder: updatedFeeder
    });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};
