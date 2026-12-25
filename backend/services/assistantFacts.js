// Normalize records into claims the customer assistant can actually support.
// No telemetry exists in these source models. Never synthesize volts or safety.
export const parseDate = (value) => {
  if (value == null || value === "") return null;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date : null;
};

export const formatRecordedDate = (value) => {
  const date = parseDate(value);
  if (!date) return null;
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Africa/Lagos", dateStyle: "medium", timeStyle: "short",
  }).format(date) + " WAT";
};

export const buildAssistantFacts = ({
  feeder, area, powerStatus = null, activeOutages = null, reports = null,
  prediction = null, powerLogs = null, now = new Date()
}) => {
  const outageRecords = Array.isArray(activeOutages) ? activeOutages : null;
  const reportRecords = Array.isArray(reports) ? reports : null;
  const logRecords = Array.isArray(powerLogs) ? powerLogs : null;
  const status = ["on", "off", "maintenance"].includes(powerStatus?.status)
    ? powerStatus.status : null;
  const rawStatusTime = parseDate(powerStatus?.lastUpdated || powerStatus?.updatedAt);
  const statusTime = rawStatusTime && rawStatusTime <= now ? rawStatusTime : null;
  // A status record without a valid timestamp is not current evidence.
  // An active outage and an on record are conflicting evidence, not a restoration.
  const inconsistentFlag = typeof powerStatus?.isActive === "boolean"
    && status && (status === "on") !== powerStatus.isActive;
  const hasOutage = (outageRecords?.length ?? 0) > 0;
  const conflict = (status === "on" && hasOutage) || inconsistentFlag;
  const state = conflict ? "conflict" : status && statusTime
    ? status : powerStatus ? "unknown" : hasOutage ? "reported_outage" : "unknown";
  const latestOutage = outageRecords?.[0];
  const outageUpdated = parseDate(latestOutage?.updatedAt || latestOutage?.createdAt);
  // Only dedicated restoration fields are trusted. estimatedNextOutage is
  // historically overloaded by admin writes and must not be interpreted as an ETA.
  const isOff = ["off", "maintenance", "reported_outage"].includes(state);
  const estimates = isOff ? [
    ...(state === "reported_outage" ? [] : [{ value: powerStatus?.expectedRestoreTime, updated: statusTime }]),
    ...(state === "maintenance" ? [{ value: powerStatus?.maintenanceEnd, updated: statusTime }] : []),
    ...(outageRecords || []).map(record => ({
      value: record.estimatedRestoreTime, updated: parseDate(record.updatedAt || record.createdAt)
    }))
  ].map(entry => ({ ...entry, date: parseDate(entry.value) })).filter(entry => entry.date) : [];
  const uniqueEstimates = [...new Set(estimates.map(entry => entry.date.getTime()))];
  const eta = uniqueEstimates.length === 1 ? new Date(uniqueEstimates[0]) : null;
  const sourceUpdates = estimates.map(e => e.updated).filter(d => d && d <= now);
  const etaUpdated = sourceUpdates.length ? new Date(Math.max(...sourceUpdates.map(d => d.getTime()))) : null;
  const etaStatus = uniqueEstimates.length > 1 ? "conflict"
    : !eta || outageRecords?.length === 100 ? "unknown" : eta.getTime() <= now.getTime() ? "elapsed" : "recorded";

  const risk = ["low", "medium", "high", "critical"].includes(prediction?.riskLevel)
    ? prediction.riskLevel : null;
  const confidence = typeof prediction?.confidence === "number" &&
    Number.isFinite(prediction.confidence) && prediction.confidence >= 0 && prediction.confidence <= 1
    ? prediction.confidence : null;
  const predictionTime = parseDate(prediction?.generatedAt || prediction?.createdAt);

  return {
    feeder: feeder || null, area: area || null, state, statusTime,
    outageCount: outageRecords?.length ?? null, outageUpdated,
    // Record types are labels, not a verified technical cause.
    outageType: latestOutage?.outageType || null,
    outageStart: parseDate(latestOutage?.createdAt),
    maintenanceStart: state === "maintenance" ? parseDate(powerStatus?.maintenanceStart) : null,
    maintenanceReason: state === "maintenance" && powerStatus?.maintenanceReason &&
      powerStatus.maintenanceReason !== "Scheduled maintenance"
      ? powerStatus.maintenanceReason : null,
    eta, etaStatus, etaUpdated,
    reportCount: reportRecords?.length ?? null,
    reportLimitReached: reportRecords?.length === 100,
    lowVoltageReports: reportRecords?.filter(r => r.issueType === "Low Voltage").length ?? null,
    transformerReports: reportRecords?.filter(r => r.issueType === "Transformer Fault").length ?? null,
    logCount: logRecords?.length ?? null,
    offLogCount: logRecords?.filter(r => r.status === "off").length ?? null,
    logLimitReached: logRecords?.length === 100,
    prediction: predictionTime && predictionTime <= now && risk ? { risk, confidence, recordedAt: predictionTime } : null,
  };
};
