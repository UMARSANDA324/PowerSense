import axios from "axios";
import Report from "../models/Report.js";
import Outage from "../models/Outage.js";
import PowerStatus from "../models/PowerStatus.js";
import Prediction from "../models/Prediction.js";
import Feeder from "../models/Location/Feeder.js";
import PowerLog from "../models/PowerLog.js";
import { detectIntent, detectLanguage } from "./intentEngine.js";
import { getMemory, updateMemory } from "./conversationMemory.js";
import { routeResponse } from "./responseRouter.js";
import { buildAssistantFacts } from "./assistantFacts.js";
import { isValidGeminiKey } from "./aiKeyValidator.js";

const GEMINI_KEY = process.env.GEMINI_API_KEY;
const ANALYTICS_CACHE_TTL_MS = 60 * 1000;
const analyticsSnapshotCache = new Map();

if (!isValidGeminiKey(GEMINI_KEY)) {
  console.warn("[AI] GEMINI_API_KEY is not set or placeholder — Using high-fidelity heuristic simulation mode.");
}

const escapeRegex = (value = "") => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const getAnalyticsStatsLabel = ({ activeOutagesCount, globalRiskScore }) => {
  if (activeOutagesCount > 0) return "Alert";
  if (globalRiskScore < 40) return "Critical";
  if (globalRiskScore < 75) return "Watch";
  return "Stable";
};

const getBaseAnalyticsInsights = ({ highRiskFeeders, activeOutagesCount }) => [
  highRiskFeeders.length > 0
    ? `High probability of issues in ${highRiskFeeders[0].feeder} feeder due to frequent incidents.`
    : "Grid stability is currently optimal across all monitored feeders.",
  activeOutagesCount > 0
    ? `Currently tracking ${activeOutagesCount} active outages across the network.`
    : "No active wide-area outages detected.",
  "AI models predict increased load sharing may be required in high-risk zones.",
  "Maintenance teams should prioritize feeders with 'Red' status."
];

const getCachedAnalyticsSnapshot = async ({ range, buildSnapshot }) => {
  const cacheKey = `analytics:${range}`;
  const now = Date.now();
  const existingEntry = analyticsSnapshotCache.get(cacheKey);

  if (existingEntry?.data && now - existingEntry.updatedAt < ANALYTICS_CACHE_TTL_MS) {
    return existingEntry.data;
  }

  if (existingEntry?.promise) {
    return existingEntry.promise;
  }

  const buildPromise = (async () => {
    try {
      const data = await buildSnapshot();
      analyticsSnapshotCache.set(cacheKey, { data, updatedAt: Date.now(), promise: null });
      return data;
    } catch (error) {
      if (existingEntry?.data) {
        console.warn(`[AI Service] Returning stale analytics snapshot for ${range}:`, error.message);
        return existingEntry.data;
      }
      throw error;
    } finally {
      const latestEntry = analyticsSnapshotCache.get(cacheKey);
      if (latestEntry?.promise) {
        analyticsSnapshotCache.set(cacheKey, { ...latestEntry, promise: null });
      }
    }
  })();

  analyticsSnapshotCache.set(cacheKey, {
    data: existingEntry?.data || null,
    updatedAt: existingEntry?.updatedAt || 0,
    promise: buildPromise
  });

  return buildPromise;
};

/**
 * Strips markdown code blocks from a text string.
 */
const cleanJSONString = (str) => {
  if (!str) return "";
  return str
    .replace(/```json/gi, "")
    .replace(/```/gi, "")
    .trim();
};

/**
 * Generates a concise executive narrative from already-collected platform facts.
 * The caller remains responsible for deterministic scoring and heuristic fallback.
 */
export const generateExecutiveNarrative = async (facts) => {
  if (!isValidGeminiKey(GEMINI_KEY)) return null;

  const promptText = `You are the Litha Platform Executive Intelligence assistant.
Use only the supplied platform facts. Do not invent values, causes, or recommendations.
Return raw JSON only using this schema:
{
  "summary": "one concise executive sentence",
  "insights": ["up to 3 concise evidence-based insights"],
  "recommendations": ["up to 3 actionable recommendations grounded in the facts"]
}
Platform facts:
${JSON.stringify(facts)}`;

  try {
    const response = await axios.post(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash:generateContent?key=${GEMINI_KEY}`,
      { contents: [{ parts: [{ text: promptText }] }] },
      { headers: { "Content-Type": "application/json" }, timeout: 8000 }
    );

    const candidateText = response?.data?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!candidateText) return null;

    const parsed = JSON.parse(cleanJSONString(candidateText));
    if (typeof parsed.summary !== "string" || !Array.isArray(parsed.insights) || !Array.isArray(parsed.recommendations)) {
      return null;
    }

    return {
      source: "gemini",
      summary: parsed.summary.trim(),
      insights: parsed.insights.filter(Boolean).slice(0, 3),
      recommendations: parsed.recommendations.filter(Boolean).slice(0, 3)
    };
  } catch (error) {
    console.warn(`[AI Service] Executive narrative unavailable: ${error.message}`);
    return null;
  }
};

/**
 * Heuristic generator to serve as fallback for report analysis.
 */
const getHeuristicReportAnalysis = (report) => {
  const issue = (report.issueType || "Other").toLowerCase();
  const desc = (report.description || "").toLowerCase();
  const area = report.area || "Unknown Area";
  const feeder = report.feeder || "Unknown Feeder";

  let classification = "Other";
  let severity = "medium";
  let summary = `Incident reported in ${area} on ${feeder} feeder.`;
  let likelyCauses = ["Grid instability", "Local load sharing"];
  let suggestedActions = ["Deploy grid team to verify feeder status"];

  if (issue.includes("outage") || issue.includes("no light") || desc.includes("no light")) {
    classification = "Power Outage";
    severity = desc.includes("spark") || desc.includes("fire") || desc.includes("pole") ? "high" : "medium";
    summary = `Total power blackout reported in ${area} on the ${feeder} feeder.`;
    likelyCauses = ["Feeder breaker trip", "Substation protection lock", "Scheduled load shedding"];
    suggestedActions = ["Check substation circuit breakers", "Confirm planned maintenance schedules", "Initiate feeder line inspection"];
  } else if (issue.includes("voltage") || issue.includes("low") || desc.includes("low voltage") || desc.includes("fluctuat")) {
    classification = "Low Voltage";
    severity = "medium";
    summary = `Voltage drop and severe fluctuations affecting consumer appliances in ${area}.`;
    likelyCauses = ["Distribution transformer overload", "Imbalanced single-phase loading", "High resistance joint on neutral line"];
    suggestedActions = ["Perform load measurements on active phases", "Inspect low-tension distribution lines", "Ensure neutral ground integrity"];
  } else if (issue.includes("spark") || issue.includes("transformer") || desc.includes("spark") || desc.includes("explode") || desc.includes("transformer")) {
    classification = "Transformer Fault";
    severity = "high";
    summary = `Visible sparks or thermal anomalies detected at the local distribution transformer on ${feeder}.`;
    likelyCauses = ["Low transformer oil levels", "Dielectric breakdown in windings", "Short circuit due to overlapping distribution cables"];
    suggestedActions = ["Isolate the transformer at the feeder pillar", "Deploy urgent maintenance unit to check oil levels", "Test insulation resistance"];
  } else if (issue.includes("pole") || issue.includes("broken") || desc.includes("pole") || desc.includes("fallen")) {
    classification = "Cable Issue"; // Maps to standard categories
    severity = "critical";
    summary = `Severe physical infrastructure damage: Fallen or broken electricity pole in ${area}.`;
    likelyCauses = ["Heavy storm winds", "Vehicular accident impact", "Rotten wooden pole foundation"];
    suggestedActions = ["Isolate overhead line segment immediately to prevent electrocution", "Dispatch poles replacement crew", "Re-string distribution lines"];
  } else if (issue.includes("cable") || issue.includes("wire") || desc.includes("cable") || desc.includes("wire")) {
    classification = "Cable Issue";
    severity = "high";
    summary = `Distribution line cable fault or snapped overhead wire reported on ${feeder}.`;
    likelyCauses = ["Overheating due to line overload", "Tree branches contact", "Aging cable insulation failure"];
    suggestedActions = ["Trace cable line to identify point of snap", "Isolate overhead lines", "Splice or replace damaged cable sections"];
  }

  return {
    classification,
    severity,
    summary,
    likelyCauses,
    suggestedActions
  };
};

/**
 * Analyzes an outage report using the official Google Gemini API (or high-fidelity local fallback).
 */
export const analyzeReportWithAI = async (reportId) => {
  try {
    const report = await Report.findById(reportId);
    if (!report) throw new Error("Report not found");

    // Standard high-fidelity fallback if key is missing or placeholder
    if (!isValidGeminiKey(GEMINI_KEY)) {
      const fallback = getHeuristicReportAnalysis(report);
      report.aiClassification = fallback.classification;
      report.severity = fallback.severity;
      report.aiSummary = fallback.summary;
      await report.save();

      return {
        classification: fallback.classification,
        severity: fallback.severity,
        summary: fallback.summary,
        insights: `[Local AI Engine] Likely Causes: ${fallback.likelyCauses.join(", ")}. Suggested Maintenance: ${fallback.suggestedActions.join(", ")}`
      };
    }

    const promptText = `Analyze this electricity incident report for the Litha platform:
- Issue Type: ${report.issueType}
- Description: ${report.description}
- Area: ${report.area}
- Feeder: ${report.feeder}

You MUST return a raw, valid JSON object matching this exact schema:
{
  "classification": "Power Outage" | "Low Voltage" | "Transformer Fault" | "Cable Issue" | "Other",
  "severity": "low" | "medium" | "high" | "critical",
  "summary": "Brief 1-sentence description under 20 words",
  "likelyCauses": ["Cause 1", "Cause 2"],
  "suggestedActions": ["Action 1", "Action 2"]
}
Do not include any markdown tags, backticks (\`\`\`json), or conversational preambles. Output raw JSON only.`;

    const geminiUrl = `https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash:generateContent?key=${GEMINI_KEY}`;
    
    const response = await axios.post(geminiUrl, {
      contents: [
        {
          parts: [
            {
              text: promptText
            }
          ]
        }
      ]
    }, {
      headers: { "Content-Type": "application/json" },
      timeout: 8000
    });

    const candidateText = response?.data?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!candidateText) {
      throw new Error("Empty response from Gemini API");
    }

    const cleanedJson = cleanJSONString(candidateText);
    const parsed = JSON.parse(cleanedJson);

    report.aiClassification = parsed.classification || report.issueType || "Other";
    report.severity = parsed.severity || "medium";
    report.aiSummary = parsed.summary || report.description;
    await report.save();

    return {
      classification: report.aiClassification,
      severity: report.severity,
      summary: report.aiSummary,
      insights: `Likely Causes: ${(parsed.likelyCauses || []).join(", ")}. Suggested Maintenance: ${(parsed.suggestedActions || []).join(", ")}`
    };

  } catch (error) {
    console.error(`[AI Service] Error analyzing report: ${error.message}. falling back to local heuristic model.`);
    
    // Graceful recovery: Fallback model
    try {
      const report = await Report.findById(reportId);
      if (report) {
        const fallback = getHeuristicReportAnalysis(report);
        report.aiClassification = fallback.classification;
        report.severity = fallback.severity;
        report.aiSummary = fallback.summary;
        await report.save();

        return {
          classification: fallback.classification,
          severity: fallback.severity,
          summary: fallback.summary,
          insights: `[AI Fallback] Likely Causes: ${fallback.likelyCauses.join(", ")}. Suggested Maintenance: ${fallback.suggestedActions.join(", ")}`
        };
      }
    } catch (innerError) {
      console.error("[AI Service] Fallback failed:", innerError.message);
    }

    return {
      classification: "Other",
      severity: "medium",
      summary: "AI analysis unavailable at this time.",
      insights: "Suggested Maintenance: Deploy standard check team to investigate."
    };
  }
};

/**
 * Customer grid chat. Record-backed deterministic answers are deliberately
 * independent of the configured generative provider (including provider failure).
 * The report classification/executive AI workflows remain unchanged.
 */
export const chatAssistant = async ({ userQuery, context = {}, user = null }) => {
  const query = typeof userQuery === "string" ? userQuery.trim() : "";
  const safeContext = context && typeof context === "object" ? context : {};
  const memoryKey = user?._id ? `${user.companyId || "none"}:${user._id}` : null;
  const memory = getMemory(memoryKey);
  const language = detectLanguage(query, safeContext.locale, memory.language || safeContext.previousLocale);
  const detectedIntent = detectIntent(query);
  const intent = detectedIntent === "GENERAL_CHAT" && /^(?:nan fa|shi fa|yanzu fa|what about now|and now)[?!.\s]*$/i.test(query) && memory.currentIntent
    ? memory.currentIntent : detectedIntent;
  const isHausa = language === "ha";
  const asText = value => typeof value === "string" ? value.trim().slice(0, 160) : "";
  const area = asText(safeContext.area || safeContext.ward || user?.ward || safeContext.state || user?.state);
  const feederHint = asText(safeContext.feeder || user?.assignedFeeders?.[0]?.name || user?.feeder || memory.currentFeeder);
  let feeder = null;
  let nameUnique = false;

  // Resolve an actual active feeder. Legacy outage/report/prediction records use
  // feeder names; only read them when the name uniquely identifies this feeder
  // within its company. Never cross-match records merely because area names match.
  try {
    const companyScope = user?.companyId && user.role !== "platform-owner"
      ? { companyId: user.companyId } : {};
    const candidates = await Feeder.find({ isActive: true, ...companyScope })
      .select("_id name companyId").lean();
    const words = query.normalize("NFKC").toLowerCase();
    const matches = candidates.filter(f => typeof f.name === "string" && f.name.trim() &&
      new RegExp(`(?:^|[^\\p{L}\\p{N}])${escapeRegex(f.name.toLowerCase())}(?:$|[^\\p{L}\\p{N}])`, "u").test(words));
    const exactHint = candidates.filter(f =>
      String(f._id) === feederHint || f.name?.toLowerCase() === feederHint.toLowerCase());
    const possible = matches.length ? matches : exactHint;
    if (possible.length === 1 && possible[0].companyId) {
      feeder = possible[0];
      nameUnique = candidates.filter(f => String(f.companyId) === String(feeder.companyId)
        && f.name?.toLowerCase() === feeder.name.toLowerCase()).length === 1;
    }
  } catch {
    // Resolution failure must not turn into an on/off guess.
  }

  let powerStatus = null, activeOutages = null, reports = null, prediction = null, powerLogs = null;
  if (feeder) {
    const now = new Date();
    const since = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
    const identity = { feeder: feeder._id, companyId: feeder.companyId };
    const named = { feeder: { $regex: new RegExp(`^${escapeRegex(feeder.name)}$`, "i") }, companyId: feeder.companyId };
    const results = await Promise.allSettled([
      PowerStatus.findOne(identity).select("status isActive lastUpdated updatedAt expectedRestoreTime maintenanceStart maintenanceEnd maintenanceReason").lean(),
      nameUnique ? Outage.find({ ...named, active: true }).select("outageType estimatedRestoreTime updatedAt createdAt").sort({ updatedAt: -1 }).limit(100).lean() : Promise.resolve(null),
      nameUnique ? Report.find({ ...named, createdAt: { $gte: since, $lte: now } }).select("issueType").sort({ createdAt: -1 }).limit(100).lean() : Promise.resolve(null),
      nameUnique ? Prediction.findOne(named).select("riskLevel confidence generatedAt createdAt").sort({ generatedAt: -1 }).lean() : Promise.resolve(null),
      PowerLog.find({ ...identity, timestamp: { $gte: since, $lte: now } }).select("status timestamp").sort({ timestamp: -1 }).limit(100).lean()
    ]);
    [powerStatus, activeOutages, reports, prediction, powerLogs] = results.map(result =>
      result.status === "fulfilled" ? result.value : null);
  }

  const facts = buildAssistantFacts({
    feeder: feeder?.name, area, powerStatus, activeOutages, reports, prediction, powerLogs
  });
  const needsFeeder = !feeder && !["APPLIANCE_SAFETY", "LOW_VOLTAGE", "VOLTAGE_STATUS", "TRANSFORMER"].includes(intent);
  const text = needsFeeder
    ? isHausa
      ? "Ba a tabbatar da layin wutarka ba tukuna. Don Allah ka bayyana cikakken sunan layinka (feeder), don mu duba bayanan da aka adana."
      : "Your feeder has not been verified yet. Please specify the exact feeder name so we can check recorded information."
    : routeResponse({ intent, context: facts, isHausa });

  // Only authenticated users have conversation memory. Never reuse another
  // anonymous visitor's feeder, language or report history.
  updateMemory(memoryKey, { currentFeeder: feeder?.name || null, currentArea: area || null, language, currentIntent: intent });
  return { text, language, source: "recorded-data" };
};

/**
 * Fetch and generate analytics data for the Smart AI Dashboard.
 */
export const getAnalyticsDashboardData = async (opts = {}) => {
  // opts.range: "today" | "week" | "month" (defaults to week)
  const range = (opts.range || "week").toLowerCase();
  const end = new Date();
  let start = new Date();
  if (range === "today") {
    start.setHours(0, 0, 0, 0);
  } else if (range === "month") {
    start.setDate(start.getDate() - 30);
  } else { // week
    start.setDate(start.getDate() - 7);
  }

  // Get user's assigned feeder for filtering
  const userFeederName = opts.user?.assignedFeeders?.[0]?.name || opts.user?.feeder;
  const userFeederId = opts.user?.assignedFeeders?.[0]?._id;

  // Get user's feeder band for band-based analytics
  let userFeederBand = null;
  if (userFeederId) {
    const userFeederDoc = await Feeder.findById(userFeederId).select("band").lean();
    userFeederBand = userFeederDoc?.band || null;
  } else if (userFeederName) {
    const userFeederDoc = await Feeder.findOne({ name: { $regex: new RegExp(`^${userFeederName}$`, "i") } }).select("band").lean();
    userFeederBand = userFeederDoc?.band || null;
  }

  // Helper to compute uptime percent from power logs for a feeder
  const computeUptimePercent = (logs, periodStart, periodEnd) => {
    if (!logs || logs.length === 0) return null;
    let uptimeMs = 0;
    for (let i = 0; i < logs.length; i++) {
      const curr = logs[i];
      const nextTime = (i + 1 < logs.length) ? new Date(logs[i + 1].timestamp) : periodEnd;
      const currTime = new Date(curr.timestamp) < periodStart ? periodStart : new Date(curr.timestamp);
      const dt = Math.max(0, nextTime - currTime);
      if (curr.status === 'on') uptimeMs += dt;
    }
    const totalMs = periodEnd - periodStart;
    return Math.max(0, Math.min(100, Math.round((uptimeMs / totalMs) * 10000) / 100)); // percent with 2 decimals
  };
  try {
    // Include user's feeder and band in cache key to prevent cross-feeder/band data leakage
    const cacheKeySuffix = `${userFeederName || userFeederId || 'global'}:${userFeederBand || 'all'}`;
    const sharedAnalytics = await getCachedAnalyticsSnapshot({
      range: `${range}:${cacheKeySuffix}`,
      buildSnapshot: async () => {
        // Build feeder filter based on user's assigned feeder
        // Note: PowerStatus.feeder is ObjectId, so we need to resolve feeder name to ObjectId
        let feederObjectIdFilter = {};
        let feederNameFilter = {};
        
        if (userFeederId) {
          feederObjectIdFilter = { feeder: userFeederId };
          feederNameFilter = { feeder: userFeederName || userFeederId.toString() };
        } else if (userFeederName) {
          // For PowerStatus (ObjectId), we need to find the feeder document first
          const targetFeeder = await Feeder.findOne({ name: { $regex: new RegExp(`^${userFeederName}$`, "i") } }).select("_id").lean();
          if (targetFeeder) {
            feederObjectIdFilter = { feeder: targetFeeder._id };
          }
          feederNameFilter = { feeder: userFeederName };
        }

        const hasFeederFilter = Object.keys(feederObjectIdFilter).length > 0;
        
        const [
          activeOutageFeeders,
          offlineFeederIds,
          activeOutages,
          recentReports,
          feedersList,
          outagesInRange
        ] = await Promise.all([
          hasFeederFilter 
            ? Outage.distinct("feeder", { active: true, ...feederNameFilter })
            : Outage.distinct("feeder", { active: true }),
          hasFeederFilter
            ? PowerStatus.distinct("feeder", { status: { $in: ["off", "maintenance"] }, ...feederObjectIdFilter })
            : PowerStatus.distinct("feeder", { status: { $in: ["off", "maintenance"] } }),
          Outage.find({ active: true, createdAt: { $gte: start, $lte: end }, ...feederNameFilter })
            .select("feeder")
            .lean(),
          Report.find({ createdAt: { $gte: start, $lte: end }, ...feederNameFilter })
            .select("feeder createdAt")
            .sort({ createdAt: -1 })
            .limit(200)
            .lean(),
          Feeder.find(userFeederBand ? { band: userFeederBand } : {}).select("_id name band").lean(),
          Outage.find({ createdAt: { $gte: start, $lte: end }, ...feederNameFilter })
            .select("feeder estimatedRestoreTime createdAt")
            .lean()
        ]);

        const activeOutageFeederIds = new Set([
          ...activeOutageFeeders.map((feeder) => feeder?.toString()).filter(Boolean),
          ...offlineFeederIds.map((feeder) => feeder?.toString()).filter(Boolean)
        ]);
        const currentlyActiveOutagesCount = activeOutageFeederIds.size;

        const startOfToday = new Date();
        startOfToday.setHours(0, 0, 0, 0);
        const endOfToday = new Date();
        endOfToday.setHours(23, 59, 59, 999);
        const reportsTodayCount = recentReports.filter((report) => new Date(report.createdAt) >= startOfToday).length;

        // Authoritative Outages Today metric from persisted PowerLog operational events
        const outageLogQuery = {
          timestamp: { $gte: startOfToday, $lte: endOfToday },
          status: "off"
        };
        if (opts.user?.companyId && opts.user?.role !== "platform-owner") {
          outageLogQuery.companyId = opts.user.companyId;
        }
        if (hasFeederFilter && feederObjectIdFilter.feeder) {
          outageLogQuery.feeder = feederObjectIdFilter.feeder;
        } else if (hasFeederFilter && feederNameFilter.feeder) {
          outageLogQuery.$or = [
            { feederName: feederNameFilter.feeder },
            ...(feederNameFilter.feeder.match(/^[0-9a-fA-F]{24}$/) ? [{ feeder: feederNameFilter.feeder }] : [])
          ];
        }

        const outagesTodayCount = await PowerLog.countDocuments(outageLogQuery);
        const activeOutagesCount = outagesTodayCount;

        // Create a map of feeder IDs to feeder data
        const feedersMap = {};
        const feederIdToName = {};
        const feederNameToId = {};
        for (const feeder of feedersList) {
          const idStr = feeder._id.toString();
          feedersMap[idStr] = {
            _id: feeder._id,
            name: feeder.name,
            incidents: 0,
            outages: 0,
            uptimePercent: null,
            avgRestoreMinutes: null
          };
          feederIdToName[idStr] = feeder.name;
          feederNameToId[feeder.name.toLowerCase()] = idStr;
        }

        // Process recent reports
        recentReports.forEach((report) => {
          let feederKey = null;
          // Try to find feeder by ID first
          if (report.feeder && feederIdToName[report.feeder]) {
            feederKey = report.feeder;
          } 
          // Then try by name (case insensitive)
          else if (report.feeder) {
            const nameLower = report.feeder.toLowerCase();
            if (feederNameToId[nameLower]) {
              feederKey = feederNameToId[nameLower];
            }
          }
          
          if (feederKey && feedersMap[feederKey]) {
            feedersMap[feederKey].incidents += 1;
          }
        });

        // Process outages
        const outageDurations = {};
        for (const outage of outagesInRange) {
          let feederKey = null;
          if (outage.feeder && feederIdToName[outage.feeder]) {
            feederKey = outage.feeder;
          } 
          else if (outage.feeder) {
            const nameLower = outage.feeder.toLowerCase();
            if (feederNameToId[nameLower]) {
              feederKey = feederNameToId[nameLower];
            }
          }
          
          if (feederKey && feedersMap[feederKey]) {
            feedersMap[feederKey].outages += 1;

            if (outage.estimatedRestoreTime && outage.createdAt) {
              const mins = Math.abs(new Date(outage.estimatedRestoreTime) - new Date(outage.createdAt)) / 60000;
              outageDurations[feederKey] = outageDurations[feederKey] || [];
              outageDurations[feederKey].push(mins);
            }
          }
        }

        const feederHealthArr = [];
        const periodStart = start;
        const periodEnd = end;
        const feederIds = feedersList.map((feeder) => feeder._id);
        const allFeederKeys = Object.keys(feedersMap);

        let allPowerLogs = [];
        try {
          allPowerLogs = await PowerLog.find({
            feeder: { $in: feederIds },
            timestamp: { $gte: periodStart, $lte: periodEnd }
          })
            .select("feeder status timestamp")
            .sort({ timestamp: 1 })
            .lean();
        } catch (err) {
          console.error("[AI Service] Bulk PowerLog fetch error:", err.message);
        }

        const logsByFeeder = new Map();
        for (const log of allPowerLogs) {
          const feederKey = log.feeder?.toString() || "unknown";
          if (!logsByFeeder.has(feederKey)) logsByFeeder.set(feederKey, []);
          logsByFeeder.get(feederKey).push(log);
        }

        // Helper function to get rating from health score
        const getRating = (score) => {
          if (score >= 90) return "Excellent";
          if (score >= 75) return "Very Good";
          if (score >= 60) return "Good";
          if (score >= 40) return "Fair";
          return "Poor";
        };

        for (const key of allFeederKeys) {
            const feederEntry = feedersMap[key];
            const logs = logsByFeeder.get(key) || [];
            const uptime = computeUptimePercent(logs, periodStart, periodEnd);
            const restoreArr = outageDurations[key] || [];
            const avgRestore = restoreArr.length
                ? Math.round((restoreArr.reduce((total, minutes) => total + minutes, 0) / restoreArr.length) * 100) / 100
                : null;

            // Calculate Health Score (0-100, higher is better)
            // Base score: if we have uptime data, use that; otherwise start at 90
            let healthScore = uptime !== null ? uptime : 90;
            
            // Subtract points for incidents and outages
            healthScore -= feederEntry.incidents * 2; // 2 points per incident
            healthScore -= feederEntry.outages * 15; // 15 points per outage
            
            // Clamp to 0-100
            healthScore = Math.max(0, Math.min(100, healthScore));
            
            // Determine status color (reverse of previous risk score logic)
            let status = "Green";
            if (healthScore < 60) status = "Red";
            else if (healthScore < 75) status = "Yellow";

            // Calculate AI Confidence (0-100, higher is more confident)
            let aiConfidence = 50; // Base confidence
            
            // Factor 1: Number of historical records (logs)
            if (logs.length >= 50) aiConfidence += 25;
            else if (logs.length >= 20) aiConfidence += 15;
            else if (logs.length >= 5) aiConfidence += 5;
            
            // Factor 2: Data completeness (uptime data available)
            if (uptime !== null) aiConfidence += 20;
            
            // Factor 3: Trend consistency (stable vs fluctuating)
            if (logs.length > 0) {
                let statusChanges = 0;
                for (let i = 1; i < logs.length; i++) {
                    if (logs[i].status !== logs[i-1].status) statusChanges++;
                }
                const changeRate = statusChanges / logs.length;
                if (changeRate < 0.1) aiConfidence += 15; // Very stable
                else if (changeRate < 0.3) aiConfidence += 10; // Somewhat stable
                else if (changeRate < 0.5) aiConfidence += 5; // Moderately stable
            }
            
            // Clamp to 0-100
            aiConfidence = Math.max(0, Math.min(100, aiConfidence));

            feederHealthArr.push({
                feederId: feederEntry._id,
                feeder: feederEntry.name,
                incidents: feederEntry.incidents,
                activeOutages: feederEntry.outages,
                uptimePercent: uptime,
                avgRestoreMinutes: avgRestore,
                healthScore,
                rating: getRating(healthScore),
                aiConfidence,
                status
            });
        }

        // Sort by health score descending (best first)
        feederHealthArr.sort((a, b) => (b.healthScore || 0) - (a.healthScore || 0));

        const validScores = feederHealthArr.filter((item) => item.healthScore !== null).map((item) => item.healthScore);
        const validUptimes = feederHealthArr
          .filter((item) => item.uptimePercent !== null)
          .map((item) => item.uptimePercent);
        // globalRiskScore is now average health score (higher is better)
        const globalRiskScore = validScores.length
          ? Math.round(validScores.reduce((total, score) => total + score, 0) / validScores.length)
          : 90;
        const globalUptimePercent = validUptimes.length
          ? Math.round(validUptimes.reduce((total, uptime) => total + uptime, 0) / validUptimes.length)
          : 92;
        const highRiskFeeders = feederHealthArr.filter((item) => item.status === "Red" || item.status === "Yellow");

        return {
          range,
          periodStart: periodStart.toISOString(),
          periodEnd: periodEnd.toISOString(),
          outagesTodayCount,
          activeOutagesCount,
          currentlyActiveOutagesCount,
          recentReportsCount: reportsTodayCount,
          feederHealth: feederHealthArr,
          globalRiskScore,
          globalUptimePercent,
          statsLabel: getAnalyticsStatsLabel({ activeOutagesCount, globalRiskScore }),
          insights: getBaseAnalyticsInsights({ highRiskFeeders, activeOutagesCount })
        };
      }
    });

    const { feederHealth: feederHealthArr } = sharedAnalytics;

    const businessModeEnabled = !!opts.user?.businessModeEnabled;
    const businessType = opts.user?.businessType || "business";
    const targetFeeder = opts.user?.feeder
      ? feederHealthArr.find(
          (feeder) =>
            feeder.feeder?.toLowerCase() === opts.user.feeder?.toLowerCase() ||
            feeder.feederId?.toString() === opts.user.feeder?.toString()
        )
      : null;
    const businessTypeLabel = (() => {
      switch (businessType) {
        case "retail": return "retail operation";
        case "manufacturing": return "manufacturing site";
        case "hospitality": return "hospitality business";
        case "office": return "office or service hub";
        case "agriculture": return "agricultural operation";
        case "services": return "local services business";
        default: return "business";
      }
    })();

    const insights = [...sharedAnalytics.insights];

    if (businessModeEnabled) {
      const statusText = targetFeeder ? `${targetFeeder.status} with ${targetFeeder.healthScore}% health score` : "unmapped to a monitored feeder";
      insights.unshift(`Business Mode is active. Your ${businessTypeLabel} is ${targetFeeder ? `assigned to ${targetFeeder.feeder}` : "not yet mapped to a monitored feeder"}, and is currently ${statusText}. Prioritize backup power for critical operations.`);
    } else if (opts.user) {
      insights.unshift("Enable Business Mode in your profile for tailored energy continuity alerts and smarter risk guidance.");
    }

    const businessRiskProfile = targetFeeder ? {
      feeder: targetFeeder.feeder,
      healthScore: targetFeeder.healthScore,
      status: targetFeeder.status,
      uptimePercent: targetFeeder.uptimePercent,
      businessType: businessType,
      businessModeEnabled,
    } : null;

    let userPrediction = null;
    if (opts.user?.feeder) {
      userPrediction = await Prediction.findOne({
        $or: [
          { feeder: opts.user.feeder },
          { feeder: { $regex: new RegExp(`^${escapeRegex(opts.user.feeder)}$`, "i") } }
        ]
      })
        .sort({ createdAt: -1 })
        .lean();
    }

    return {
      ...sharedAnalytics,
      userPrediction,
      businessModeEnabled,
      businessType: opts.user?.businessType || null,
      businessRiskProfile,
      insights
    };
  } catch (err) {
    console.error("[AI Service] Analytics generation error:", err.message);
    throw err;
  }
};

export const clearAnalyticsCache = () => {
  analyticsSnapshotCache.clear();
};

export default { analyzeReportWithAI, chatAssistant, getAnalyticsDashboardData, clearAnalyticsCache };
