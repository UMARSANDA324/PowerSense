/** Deterministic bilingual intent/language routing. Specific queries precede generic words. */
const normalize = (value) => typeof value === "string" ? value.normalize("NFKC").toLowerCase().trim() : "";
const contains = (q, terms) => terms.some(term => q.includes(term));
const haMarkers = /(?:^|[^\p{L}])(?:me yasa|babu|wuta|yaushe|yaya|lafiya|lafiyar|layi|layin|yanki|gyara|gyarawa|matsala|matsalar|dawo|maido|hasashe|yiwuwa|yiwuwar|korafi|korafe|ƙorafi|kididdiga|ƙididdiga|kididdigar|ƙididdigar|rawa|kayan|firji|lantarki|trafo|walƙiya|walkiya|barka|sannu|aminci|shin|nan fa)(?:$|[^\p{L}])/u;
export const detectLanguage = (query, preferredLanguage, previousLanguage) => {
  if (preferredLanguage === "ha" || preferredLanguage === "en") return preferredLanguage;
  const q = normalize(query);
  if (haMarkers.test(q)) return "ha";
  if (/\b(?:why|what|when|how|can|should|is|are|the|my|power|outage|voltage|hello|hi|health|feeder|restore|maintenance)\b/i.test(q)) return "en";
  return previousLanguage === "ha" ? "ha" : "en";
};

export const detectIntent = (query) => {
  const q = normalize(query);
  if (contains(q, ["statistic", "analytics", "most affected", "most unstable feeders", "weekly summary", "monthly summary", "kididdiga", "ƙididdiga"])) return "STATISTICS";
  if (contains(q, ["fridge", "refrigerator", "freezer", "air condition", "computer", "inverter", "water pump", "television", "appliance", "safe to use", "disconnect", "unplug", "kayan lantarki", "kayan gida", "firji", "aminci"]) || /\b(?:ac|tv)\b/.test(q)) return "APPLIANCE_SAFETY";
  if (contains(q, ["transformer", "trafo", "spark", "haskawa", "walkiya", "walƙiya", "blown"])) return "TRANSFORMER";
  if (contains(q, ["current voltage", "what is the voltage", "voltage now", "voltage level", "is voltage safe", "voltage quality", "power quality", "voltage stable", "voltage unstable", "power surge", "surge", "voltage spike", "ƙarfin lantarki", "karfin lantarki"])) return "VOLTAGE_STATUS";
  if (contains(q, ["low voltage", "fluctuat", "rawa", "karancin voltage", "ƙarancin", "karancin lantarki", "voltage drop", "voltage"])) return "LOW_VOLTAGE";
  if (contains(q, ["complaint", "report", "korafe", "korafi", "ƙorafi", "nawa aka samu"])) return "REPORT_ANALYSIS";
  if (contains(q, ["predict", "forecast", "will there be", "yiwuwar", "yiwuwa", "hasashe"])) return "PREDICTION";
  if (contains(q, ["health", "stable", "lafiya", "lafiyar", "stability", "risk level"])) return "FEEDER_HEALTH";
  if (contains(q, ["when", "return", "restore", "yaushe", "dawo", "maido"])) return "RESTORATION_TIME";
  if (contains(q, ["maintenance", "gyara", "gyarawa", "me ake"])) return "MAINTENANCE_DETAILS";
  if (contains(q, ["no light", "outage", "blackout", "babu wuta", "yasa babu", "matsalar wuta", "why", "yasa", "no electricity", "offline"])) return "OUTAGE_CAUSE";
  return "GENERAL_CHAT";
};
export default { detectIntent, detectLanguage };
