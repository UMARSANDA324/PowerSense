/**
 * Centralized, type-safe query keys for Nikola TanStack Query integration.
 * Every tenant-sensitive key includes the tenant/companyId and authorization dimensions
 * to enforce client-side multi-tenant isolation.
 */
export const queryKeys = {
  // Admin dashboard statistics
  adminStats: (companyId, role, scopeKey = "default") => [
    "adminStats",
    companyId || "global",
    role || "unknown",
    scopeKey,
  ],

  // Injection substations and associated feeders
  injectionSubstations: (companyId, role, scopeKey = "all") => [
    "injectionSubstations",
    companyId || "global",
    role || "unknown",
    scopeKey,
  ],

  // Admin accessible feeders for Power Control
  adminFeeders: (companyId, role, scopeKey = "all") => [
    "adminFeeders",
    companyId || "global",
    role || "unknown",
    scopeKey,
  ],

  // Predictions
  predictions: (companyId, feeder = "all", riskLevel = "all") => [
    "predictions",
    companyId || "global",
    feeder || "all",
    riskLevel || "all",
  ],

  // Power statuses
  powerStatus: (companyId, feederIdOrName = "default") => [
    "powerStatus",
    companyId || "global",
    String(feederIdOrName).trim(),
  ],

  allPowerStatus: (companyId, role, scopeKey = "all") => [
    "allPowerStatus",
    companyId || "global",
    role || "unknown",
    scopeKey,
  ],

  // Unread message count
  unreadCount: (userId, companyId) => [
    "unreadCount",
    userId || "anonymous",
    companyId || "global",
  ],

  // Geography & Locations
  countries: (activeOnly = false) => [
    "countries",
    activeOnly ? "active" : "all",
  ],

  states: (countryId = "all", activeOnly = false) => [
    "states",
    countryId || "all",
    activeOnly ? "active" : "all",
  ],

  feeders: (companyId, substationId = "all") => [
    "feeders",
    companyId || "global",
    substationId || "all",
  ],

  // Company metadata
  company: (companyId) => [
    "company",
    companyId || "current",
  ],

  platformStats: () => [
    "platformStats",
  ],
};

export default queryKeys;
