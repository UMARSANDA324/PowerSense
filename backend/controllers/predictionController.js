import asyncHandler from "express-async-handler";
import Prediction from "../models/Prediction.js";
import predictionService from "../services/predictionService.js";
import cacheService, { buildTenantKey } from "../services/cacheService.js";

// @desc    Run predictions immediately
// @route   POST /api/predictions/run
// @access  Admin/SuperAdmin
export const runPredictions = asyncHandler(async (req, res) => {
  const results = await predictionService.generatePredictions({ limit: 20 });

  // Invalidate predictions cache for this tenant
  const companyId = req.user?.companyId || null;
  const tenantId = req.user?.role === "platform-owner" ? "*" : (companyId ? companyId.toString() : "*");
  cacheService.delByPattern(buildTenantKey(tenantId, "predictions*")).catch(() => {});
  // If run for a tenant, also clear platform-owner aggregate prediction cache
  if (tenantId !== "*") {
    cacheService.delByPattern(buildTenantKey("platform", "predictions*")).catch(() => {});
  }

  // Emit via socket if available
  if (req.io) {
    req.io.emit("predictions:updated", { changed: true });
  }

  res.status(201).json({ success: true, results });
});

// @desc    Get latest predictions
// @route   GET /api/predictions
// @access  Protected
export const listPredictions = asyncHandler(async (req, res) => {
  // CRITICAL: Apply tenant filtering to prevent cross-tenant data leakage
  const companyId = req.user?.companyId || null;
  const filter = {};
  
  if (req.user?.role !== 'platform-owner') {
    if (!companyId) {
      return res.json({ success: true, items: [] });
    }
    filter.companyId = companyId;
  } else if (req.query.companyId) {
    filter.companyId = req.query.companyId;
  }

  // Apply optional dimensions: feeder and riskLevel
  if (req.query.feeder) {
    filter.feeder = String(req.query.feeder).trim();
  }
  if (req.query.riskLevel) {
    filter.riskLevel = String(req.query.riskLevel).trim().toLowerCase();
  }

  const tenantId = req.user?.role === 'platform-owner'
    ? (filter.companyId ? filter.companyId.toString() : 'platform')
    : (companyId ? companyId.toString() : 'unscoped');

  const feederScope = filter.feeder || 'all';
  const riskScope = filter.riskLevel || 'all';
  const cacheKey = buildTenantKey(tenantId, "predictions", feederScope, riskScope);

  const cached = await cacheService.get(cacheKey);
  if (cached) {
    return res.json(cached);
  }
  
  const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 100, 1), 500);
  const items = await Prediction.find(filter).sort({ generatedAt: -1 }).limit(limit).lean();
  const payload = { success: true, items };

  cacheService.set(cacheKey, payload, 60).catch(() => {});
  res.json(payload);
});

export default { runPredictions, listPredictions };
