import mongoose from "mongoose";
import crypto from "node:crypto";
import Company from "../models/Company.js";
import Feeder from "../models/Location/Feeder.js";
import State from "../models/Location/State.js";
import Country from "../models/Location/Country.js";
import LGA from "../models/Location/LGA.js";
import Ward from "../models/Location/Ward.js";

const id = value => String(value?._id || value || "");
const validId = value => mongoose.Types.ObjectId.isValid(id(value));
const clean = value => typeof value === "string" ? value.trim() : "";
const fold = value => clean(value).toLowerCase();
const hash = value => crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");

const selectRef = (reference, rows) => {
  const value = clean(typeof reference === "string" ? reference : id(reference));
  if (!value) return null;
  const matches = rows.filter(row => validId(value) ? id(row) === value : fold(row.name) === fold(value));
  return matches.length === 1 ? matches[0] : null;
};

async function stateFeederFilter(user, tenant) {
  const reference = clean(user.state);
  if (!reference) return null;
  const stateQuery = validId(reference) ? { _id: reference } : { name: reference };
  stateQuery.isActive = { $ne: false };
  stateQuery.status = { $nin: ["inactive", "archived"] };
  if (clean(user.country)) {
    const country = clean(user.country);
    const item = await Country.findOne(validId(country) ? { _id: country } : { name: country }).select("_id").lean();
    if (!item) return null;
    stateQuery.country = item._id;
  }
  const states = await State.find(stateQuery).select("_id").limit(2).lean();
  if (states.length !== 1) return null;
  const lgas = await LGA.find({ companyId: tenant, state: states[0]._id, isActive: { $ne: false } }).select("_id").lean();
  const lgaIds = lgas.map(x => x._id);
  const wards = await Ward.find({ companyId: tenant, lga: { $in: lgaIds }, isActive: { $ne: false } }).select("_id").lean();
  const wardIds = wards.map(x => x._id);
  return { $or: [
    { wards: { $in: wardIds } }, { wardIds: { $in: wardIds } }, { ward: { $in: wardIds } },
    { communityIds: { $in: wardIds } }, { lgaId: { $in: lgaIds } },
  ] };
}

/**
 * Freshly resolve authorized feeder IDs from server-side data for every request,
 * including cache hits. Never widen missing company/assignment or ambiguous names.
 * Consumers may view statuses in their authorized state, but history is limited
 * to the single selected feeder; admin/regional users stay assigned-feeder scoped.
 */
export async function resolvePowerReadScope(user, purpose = "status") {
  const role = user?.role;
  const platform = role === "platform-owner";
  const tenant = platform ? "platform" : id(user?.companyId);
  const empty = { tenant, role, rows: [], ids: [], tenantQuery: platform ? {} : { companyId: validId(tenant) ? tenant : null }, fingerprint: hash([role, tenant, []]) };
  if (!user || (!platform && !validId(tenant))) return empty;
  const tenantQuery = platform ? {} : { companyId: tenant };
  if (!platform) {
    const company = await Company.findById(tenant).select("status").lean();
    if (!company || ["suspended", "archived"].includes(company.status)) return empty;
  }
  const query = { ...tenantQuery, isActive: { $ne: false }, status: { $nin: ["inactive", "archived"] } };
  if (role === "admin" || role === "regional-admin") {
    const assigned = (user.assignedFeeders || []).map(id).filter(validId);
    if (!assigned.length) return empty;
    query._id = { $in: assigned };
  } else if (role === "user") {
    const stateFilter = await stateFeederFilter(user, tenant);
    if (!stateFilter) return empty;
    Object.assign(query, stateFilter);
  } else if (!platform && role !== "super-admin" && role !== "company-super-admin") {
    return empty;
  }
  let rows = await Feeder.find(query).select("_id name companyId").sort({ _id: 1 }).lean();
  if (purpose === "history" && role === "user") {
    const selected = selectRef(user.feeder, rows);
    rows = selected ? [selected] : [];
  }
  const ids = rows.map(id);
  return { tenant, role, rows, ids, tenantQuery, fingerprint: hash([role, tenant, ids]) };
}

export const resolveScopedFeeder = (scope, reference) => selectRef(reference, scope.rows);
export const scopeQuery = scope => ({ ...scope.tenantQuery, feeder: { $in: scope.ids } });
export const scopeCacheFingerprint = (scope, ...values) => hash([scope.fingerprint, ...values]);
