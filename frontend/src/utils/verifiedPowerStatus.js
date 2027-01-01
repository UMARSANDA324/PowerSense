export const unknownPowerStatus = () => ({ status: "unknown", availability: "unavailable", isActive: null, lastUpdated: null });
export const resolveDisplayedStatus = (record, error = null) => {
  if (error || record?.availability === "unavailable" || !record?.lastUpdated ||
      !Number.isFinite(new Date(record.lastUpdated).getTime())) return "unknown";
  return ["on", "off", "maintenance"].includes(record.status) ? record.status : "unknown";
};
