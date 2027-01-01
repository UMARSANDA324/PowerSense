import cacheService, { buildTenantKey, CACHE_TTLS } from "../services/cacheService.js";
import express from "express";
import mongoose from "mongoose";
import axios from "axios";
import PowerStatus from "../models/PowerStatus.js";
import Feeder from "../models/Location/Feeder.js";
import PowerLog from "../models/PowerLog.js";
import Outage from "../models/Outage.js";
import Report from "../models/Report.js";
import { protect } from "../middleware/authMiddleware.js";
import { resolvePowerReadScope, resolveScopedFeeder, scopeQuery, scopeCacheFingerprint } from "../services/powerReadScope.js";

const router = express.Router();
const scalar = value => typeof value === "string" ? value.trim() : value == null ? "" : null;
const idOf = value => String(value?._id || value || "");
const unavailable = () => ({
    status: "unknown", availability: "unavailable", isActive: null,
    lastUpdated: null, expectedOutageTime: null, expectedRestoreTime: null,
    maintenanceStart: null, maintenanceEnd: null, reason: null,
    nextScheduledOutage: null, estimatedNextOutage: null, maintenanceReason: null,
    updatedBy: null, message: "No verified power status is available."
});
const knownStatuses = new Set(["on", "off", "maintenance"]);
function verifiedStatus(record) {
    if (!record || !knownStatuses.has(record.status)) return unavailable();
    const lastUpdated = record.lastUpdated;
    if (!lastUpdated || !Number.isFinite(new Date(lastUpdated).getTime())) return unavailable();
    return { ...record, availability: "recorded", isActive: record.status === "on", lastUpdated };
}
const powerKey = (scope, kind, ...parts) => buildTenantKey(scope.tenant, "power", "scope-v2", kind, scopeCacheFingerprint(scope, ...parts));
function cacheMatchesScope(record, scope) {
    return record && scope.ids.includes(idOf(record.feeder)) &&
        (scope.role === "platform-owner" || idOf(record.companyId) === scope.tenant);
}
const bad = (res, message = "Invalid query parameters") => res.status(400).json({ message });
const denied = res => res.status(403).json({ message: "Access denied to this feeder." });
const publicActorProjection = role => role === "user" ? "fullName" : "fullName role";
const redactConsumerActor = (row, role) => role === "user" ? { ...row, updatedBy: null } : row;

router.get("/all-status", protect, async (req, res) => {
    try {
        const scope = await resolvePowerReadScope(req.user);
        if (!scope.ids.length) return res.json([]);
        const cacheKey = powerKey(scope, "all");
        const cached = await cacheService.get(cacheKey);
        if (Array.isArray(cached) && cached.every(x => cacheMatchesScope(x, scope))) return res.json(cached);
        const statuses = await PowerStatus.find(scopeQuery(scope))
            .select("feeder status isActive lastUpdated updatedAt updatedBy companyId")
            .populate("feeder", "name latitude longitude")
            .populate("updatedBy", publicActorProjection(scope.role)).lean();
        const payload = statuses.filter(x => cacheMatchesScope(x, scope)).map(x => ({
            ...redactConsumerActor(x, scope.role), ...(!knownStatuses.has(x.status) || !x.lastUpdated || !Number.isFinite(new Date(x.lastUpdated).getTime())
              ? { status: "unknown", isActive: null, lastUpdated: null, availability: "unavailable" }
              : { availability: "recorded", lastUpdated: x.lastUpdated, isActive: x.status === "on" })
        }));
        cacheService.set(cacheKey, payload, CACHE_TTLS.POWER_ALL_STATUS).catch(() => {});
        return res.json(payload);
    } catch (error) {
        console.error("Error fetching statuses:", error.name);
        return res.status(500).json({ message: "Error fetching statuses" });
    }
});

router.get("/status", protect, async (req, res) => {
    const reference = scalar(req.query.feeder);
    if (reference === null || reference.length > 160) return bad(res);
    try {
        const scope = await resolvePowerReadScope(req.user);
        let selected = reference ? resolveScopedFeeder(scope, reference)
            : scope.role === "user" ? resolveScopedFeeder(scope, req.user.feeder) : scope.rows[0];
        if (reference && !selected) return denied(res);
        if (!selected) return res.json(unavailable());
        const selectedId = idOf(selected);
        const cacheKey = powerKey(scope, "status", selectedId);
        const cached = await cacheService.get(cacheKey);
        if (cacheMatchesScope(cached, scope) && idOf(cached.feeder) === selectedId && cached.availability === "recorded") {
            return res.json(cached);
        }
        const status = await PowerStatus.findOne({ ...scope.tenantQuery, feeder: selectedId })
            .populate("feeder", "name latitude longitude").populate("updatedBy", publicActorProjection(scope.role)).lean();
        if (!cacheMatchesScope(status, scope)) return res.json(unavailable());
        const payload = redactConsumerActor(verifiedStatus(status), scope.role);
        if (payload.availability === "recorded") cacheService.set(cacheKey, payload, CACHE_TTLS.POWER_STATUS).catch(() => {});
        return res.json(payload);
    } catch (error) {
        console.error("Error fetching status:", error.name);
        return res.status(500).json({ message: "Error fetching status" });
    }
});

const emptyHistory = (page, limit) => ({
    success: true, events: [], pagination: { total: 0, page, pages: 0, limit },
    summary: { powerOnCount: 0, powerOffCount: 0, maintenanceCount: 0, totalEvents: 0 }
});
const serializeHistory = (res, payload, format) => res.json(format === "array" ? payload.events : payload);
const escapeRegex = value => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
function parseDate(value, isEnd = false) {
    if (!value) return null;
    // Date-only filters are interpreted as UTC days, not server time zone.
    const date = new Date(value);
    if (!Number.isFinite(date.getTime())) return null;
    if (isEnd && /^\d{4}-\d{2}-\d{2}$/.test(value)) date.setUTCHours(23, 59, 59, 999);
    return date;
}

router.get("/history", protect, async (req, res) => {
    try {
        const values = Object.fromEntries(["page", "limit", "status", "feeder", "feederId", "startDate", "endDate", "search", "format"].map(key => [key, scalar(req.query[key])]));
        if (Object.values(values).includes(null)) return bad(res);
        const { status, feeder, feederId, startDate, endDate, search, format } = values;
        const pageNum = values.page === "" ? 1 : Number(values.page);
        const rawLimit = values.limit === "" ? 10 : Number(values.limit);
        if (!Number.isSafeInteger(pageNum) || pageNum < 1 || pageNum > 10000 || !Number.isSafeInteger(rawLimit) || rawLimit < 1 ||
            search.length > 120 || feeder.length > 160 || feederId.length > 24 || (feederId && !mongoose.Types.ObjectId.isValid(feederId)) ||
            (status && status !== "all" && !knownStatuses.has(status.toLowerCase())) || (format && format !== "array"))
            return bad(res);
        const limitNum = Math.min(100, rawLimit);
        const start = parseDate(startDate), end = parseDate(endDate, true);
        if ((startDate && !start) || (endDate && !end) || (start && end && start > end)) return bad(res, "Invalid date range");
        const scope = await resolvePowerReadScope(req.user, "history");
        if (!scope.ids.length) return serializeHistory(res, emptyHistory(pageNum, limitNum), format);
        const requested = feederId || (feeder !== "all" ? feeder : "");
        const selected = requested ? resolveScopedFeeder(scope, requested) : null;
        if (requested && !selected) return serializeHistory(res, emptyHistory(pageNum, limitNum), format);
        const query = scopeQuery(scope);
        if (selected) query.feeder = idOf(selected); // intersect scope: selected is resolved from allowed IDs only
        if (start || end) query.timestamp = { ...(start && { $gte: start }), ...(end && { $lte: end }) };
        if (search) {
            const re = { $regex: escapeRegex(search), $options: "i" };
            query.$or = [{ feederName: re }, { reason: re }];
        }
        const summaryQuery = { ...query };
        if (knownStatuses.has(status.toLowerCase())) query.status = status.toLowerCase();
        const cacheKey = powerKey(scope, "history", pageNum, limitNum, status.toLowerCase(), selected ? idOf(selected) : "", start?.toISOString() || "", end?.toISOString() || "", search);
        const cached = await cacheService.get(cacheKey);
        if (cached?.success === true && Array.isArray(cached.events) && cached.events.every(x => cacheMatchesScope(x, scope))) {
            return serializeHistory(res, cached, format);
        }
        const [events, total, on, off, maintenance, totalEvents] = await Promise.all([
            PowerLog.find(query).sort({ timestamp: -1, _id: -1 }).skip((pageNum - 1) * limitNum).limit(limitNum)
                .populate("feeder", "name band voltageLevel color").populate("updatedBy", publicActorProjection(scope.role)).lean(),
            PowerLog.countDocuments(query),
            PowerLog.countDocuments({ ...summaryQuery, status: "on" }),
            PowerLog.countDocuments({ ...summaryQuery, status: "off" }),
            PowerLog.countDocuments({ ...summaryQuery, status: "maintenance" }),
            PowerLog.countDocuments(summaryQuery)
        ]);
        const payload = { success: true, events: events.map(x => redactConsumerActor(x, scope.role)),
            pagination: { total, page: pageNum, pages: Math.ceil(total / limitNum), limit: limitNum },
            summary: { powerOnCount: on, powerOffCount: off, maintenanceCount: maintenance, totalEvents }
        };
        cacheService.set(cacheKey, payload, CACHE_TTLS.POWER_HISTORY).catch(() => {});
        return serializeHistory(res, payload, format);
    } catch (error) {
        console.error("Error fetching history:", error.name);
        return res.status(500).json({ message: "Error fetching history" });
    }
});

router.get("/history/:id", protect, async (req, res) => {
    try {
        if (!mongoose.Types.ObjectId.isValid(req.params.id)) return bad(res, "Invalid event ID format");
        const scope = await resolvePowerReadScope(req.user, "history");
        const event = scope.ids.length ? await PowerLog.findOne({ ...scopeQuery(scope), _id: req.params.id })
            .populate("feeder", "name band voltageLevel color injectionSubstationId")
            .populate("updatedBy", publicActorProjection(scope.role)).populate("companyId", "name code").lean() : null;
        if (!event) return res.status(404).json({ message: "Historical power event not found" });
        return res.json({ success: true, event: redactConsumerActor(event, scope.role) });
    } catch (error) {
        console.error("Error fetching history detail:", error.name);
        return res.status(500).json({ message: "Error fetching event details" });
    }
});

// Cache for feeder ranking to avoid repetitive AI calls and heavy DB aggregation
const rankingCache = new Map();
const RANKING_CACHE_TTL = 5 * 60 * 1000; // 5 minutes cache duration for more dynamic updates
const GEMINI_KEY = process.env.GEMINI_API_KEY;

// Cache for previous rankings to calculate movement
const previousRankingsCache = new Map();
const PREVIOUS_RANKING_TTL = 30 * 24 * 60 * 60 * 1000; // 30 days to store previous rankings

router.get("/feeder-ranking", protect, async (req, res) => {
    try {
        const user = req.user;
        const scope = await resolvePowerReadScope(user);
        const selected = resolveScopedFeeder(scope, user.feeder || user.assignedFeeders?.[0]) || (user.role === "user" ? null : scope.rows[0]);
        const userFeederObj = selected ? await Feeder.findOne({ ...scope.tenantQuery, _id: selected._id }).lean() : null;
        if (!userFeederObj || !userFeederObj.band) {
            return res.json({ success: true, insufficientData: true });
        }

        const band = userFeederObj.band;
        const cacheKey = scopeCacheFingerprint(scope, userFeederObj._id, band);
        const cachedResult = rankingCache.get(cacheKey);
        const nowTime = Date.now();

        // 1. Fetch same band feeders (strictly tenant-scoped when companyId exists)
        const bandQuery = { ...scope.tenantQuery, _id: { $in: scope.ids }, band, isActive: { $ne: false } };
        if (user.role !== "platform-owner" && userFeederObj.companyId) {
            bandQuery.companyId = userFeederObj.companyId;
        }
        const sameBandFeeders = await Feeder.find(bandQuery).lean();
        if (sameBandFeeders.length === 0) {
            return res.json({ success: true, insufficientData: true });
        }

        const feederIds = sameBandFeeders.map(f => f._id);
        const start = new Date();
        start.setDate(start.getDate() - 30); // 30 days ago
        const end = new Date();

        // Check if user's feeder has logs in last 30 days.
        const userFeederLogsCount = await PowerLog.countDocuments({
            feeder: userFeederObj._id,
            timestamp: { $gte: start, $lte: end }
        });

        if (userFeederLogsCount < 2) {
            return res.json({ success: true, insufficientData: true });
        }

        // Fetch logs, outages, reports, and power status for all same-band feeders
        const [allLogs, allOutages, allReports, allPowerStatus] = await Promise.all([
            PowerLog.find({
                feeder: { $in: feederIds },
                timestamp: { $gte: start, $lte: end }
            }).sort({ timestamp: 1 }).lean(),
            Outage.find({
                feeder: { $in: feederIds },
                createdAt: { $gte: start, $lte: end }
            }).lean(),
            Report.find({
                feeder: { $in: feederIds.map(id => id.toString()) },
                createdAt: { $gte: start, $lte: end }
            }).lean(),
            PowerStatus.find({
                feeder: { $in: feederIds },
                lastUpdated: { $gte: start, $lte: end }
            }).lean()
        ]);

        // Helper to compute uptime
        const computeUptime = (logs, periodStart, periodEnd) => {
            if (!logs || logs.length === 0) return 0;
            let uptimeMs = 0;
            for (let i = 0; i < logs.length; i++) {
                const curr = logs[i];
                const nextTime = (i + 1 < logs.length) ? new Date(logs[i + 1].timestamp) : periodEnd;
                const currTime = new Date(curr.timestamp) < periodStart ? periodStart : new Date(curr.timestamp);
                const dt = Math.max(0, nextTime - currTime);
                if (curr.status === 'on') uptimeMs += dt;
            }
            const totalMs = periodEnd - periodStart;
            return Math.max(0, Math.min(100, Math.round((uptimeMs / totalMs) * 10000) / 100));
        };

        // Group by feeder
        const logsByFeeder = {};
        allLogs.forEach(l => {
            const fid = l.feeder?.toString();
            if (fid) {
                logsByFeeder[fid] = logsByFeeder[fid] || [];
                logsByFeeder[fid].push(l);
            }
        });

        const outagesByFeeder = {};
        allOutages.forEach(o => {
            const fid = o.feeder?.toString();
            if (fid) {
                outagesByFeeder[fid] = outagesByFeeder[fid] || [];
                outagesByFeeder[fid].push(o);
            }
        });

        const reportsByFeeder = {};
        allReports.forEach(r => {
            const feederKey = r.feeder || "unknown";
            reportsByFeeder[feederKey] = reportsByFeeder[feederKey] || [];
            reportsByFeeder[feederKey].push(r);
        });

        const powerStatusByFeeder = {};
        allPowerStatus.forEach(ps => {
            const fid = ps.feeder?.toString();
            if (fid) {
                powerStatusByFeeder[fid] = powerStatusByFeeder[fid] || [];
                powerStatusByFeeder[fid].push(ps);
            }
        });

        // Compute metrics for all feeders in band with weighted scoring
        const feedersWithMetrics = sameBandFeeders.map(feeder => {
            const fidStr = feeder._id.toString();
            const feederLogs = logsByFeeder[fidStr] || [];
            const feederOutages = outagesByFeeder[fidStr] || [];
            const feederReports = reportsByFeeder[feeder.name] || reportsByFeeder[fidStr] || [];
            const feederPowerStatus = powerStatusByFeeder[fidStr] || [];

            const uptimePercent = computeUptime(feederLogs, start, end);
            const outagesCount = feederOutages.length;
            
            const restoreTimes = feederOutages
                .filter(o => o.estimatedRestoreTime && o.createdAt)
                .map(o => Math.abs(new Date(o.estimatedRestoreTime) - new Date(o.createdAt)) / 60000);
            const avgRestoreMinutes = restoreTimes.length
                ? Math.round(restoreTimes.reduce((sum, val) => sum + val, 0) / restoreTimes.length)
                : 0;

            // Count maintenance events and duration
            const maintenanceEvents = feederPowerStatus.filter(ps => ps.status === 'maintenance');
            const maintenanceCount = maintenanceEvents.length;
            const maintenanceDuration = maintenanceEvents.reduce((total, ps) => {
                if (ps.maintenanceStart && ps.maintenanceEnd) {
                    return total + (new Date(ps.maintenanceEnd) - new Date(ps.maintenanceStart)) / 60000;
                }
                return total;
            }, 0);

            // Calculate stability trend (status changes)
            let statusChanges = 0;
            for (let i = 1; i < feederLogs.length; i++) {
                if (feederLogs[i].status !== feederLogs[i-1].status) statusChanges++;
            }
            const stabilityTrend = feederLogs.length > 0 ? (statusChanges / feederLogs.length) : 0;

            // Calculate consecutive days without outage
            let maxConsecutiveDaysOn = 0;
            let currentConsecutiveDays = 0;
            const today = new Date();
            for (let i = feederLogs.length - 1; i >= 0; i--) {
                if (feederLogs[i].status === 'on') {
                    currentConsecutiveDays++;
                    if (currentConsecutiveDays > maxConsecutiveDaysOn) {
                        maxConsecutiveDaysOn = currentConsecutiveDays;
                    }
                } else {
                    currentConsecutiveDays = 0;
                }
            }

            // Current operational health (based on latest power status)
            const currentHealth = feederPowerStatus.length > 0 
                ? (feederPowerStatus[feederPowerStatus.length - 1].status === 'on' ? 100 : 0)
                : 50;

            // Dynamic Performance Score Calculation (weighted)
            // Higher uptime = higher score (weight: 40%)
            const uptimeScore = uptimePercent * 0.4;
            
            // More outages = lower score (weight: 25%)
            const outageScore = Math.max(0, 100 - (outagesCount * 15)) * 0.25;
            
            // Long restoration = lower score (weight: 15%)
            const restoreScore = Math.max(0, 100 - Math.min(avgRestoreMinutes, 300) / 3) * 0.15;
            
            // Frequent maintenance = lower score (weight: 10%)
            const maintenanceScore = Math.max(0, 100 - (maintenanceCount * 10) - (maintenanceDuration / 60)) * 0.1;
            
            // Stable operation = higher score (weight: 5%)
            const stabilityScore = Math.max(0, 100 - (stabilityTrend * 100)) * 0.05;
            
            // Consecutive days without outage = higher score (weight: 3%)
            const consecutiveScore = Math.min(100, maxConsecutiveDaysOn * 5) * 0.03;
            
            // Current operational health = higher score (weight: 2%)
            const healthScore = currentHealth * 0.02;

            const dynamicPerformanceScore = Math.round(
                uptimeScore + outageScore + restoreScore + maintenanceScore + 
                stabilityScore + consecutiveScore + healthScore
            );

            return {
                feederId: fidStr,
                name: feeder.name,
                uptimePercent,
                outagesCount,
                avgRestoreMinutes,
                maintenanceCount,
                maintenanceDuration: Math.round(maintenanceDuration),
                stabilityTrend: Math.round(stabilityTrend * 100),
                maxConsecutiveDaysOn,
                currentHealth,
                dynamicPerformanceScore
            };
        });

        // Sort feeders by dynamic performance score (higher is better)
        feedersWithMetrics.sort((a, b) => {
            if (b.dynamicPerformanceScore !== a.dynamicPerformanceScore) {
                return b.dynamicPerformanceScore - a.dynamicPerformanceScore;
            }
            // Tiebreaker: higher uptime wins
            if (b.uptimePercent !== a.uptimePercent) {
                return b.uptimePercent - a.uptimePercent;
            }
            // Tiebreaker: fewer outages wins
            if (a.outagesCount !== b.outagesCount) {
                return a.outagesCount - b.outagesCount;
            }
            // Tiebreaker: faster restoration wins
            return a.avgRestoreMinutes - b.avgRestoreMinutes;
        });

        // Assign ranks (1-based index)
        feedersWithMetrics.forEach((f, idx) => {
            f.rank = idx + 1;
        });

        // Find user's feeder in the ranked list
        const userFeederIndex = feedersWithMetrics.findIndex(f => f.feederId === userFeederObj._id.toString());
        if (userFeederIndex === -1) {
            return res.json({ success: true, insufficientData: true });
        }

        const userFeederMetrics = feedersWithMetrics[userFeederIndex];
        const rank = userFeederMetrics.rank;
        const totalFeeders = feedersWithMetrics.length;

        const percentile = totalFeeders > 1
            ? Math.round(((totalFeeders - rank) / (totalFeeders - 1)) * 100)
            : 100;

        const leaderboard = feedersWithMetrics.map(f => ({
            feederId: f.feederId,
            name: f.name,
            rank: f.rank,
            reliabilityScore: f.dynamicPerformanceScore
        }));

        // Calculate ranking movement from previous period
        const previousRankingsKey = scopeCacheFingerprint(scope, band);
        const previousRankings = previousRankingsCache.get(previousRankingsKey);
        const currentRankingsMap = new Map(feedersWithMetrics.map(f => [f.feederId, f.rank]));
        
        const leaderboardWithMovement = feedersWithMetrics.map(f => {
            const previousRank = previousRankings?.rankings?.get(f.feederId);
            let movement = null;
            if (previousRank !== undefined && previousRank !== f.rank) {
                movement = previousRank - f.rank; // Positive = moved up, Negative = moved down
            }
            return {
                feederId: f.feederId,
                name: f.name,
                rank: f.rank,
                reliabilityScore: f.dynamicPerformanceScore,
                movement
            };
        });

        // Store current rankings for next comparison
        previousRankingsCache.set(previousRankingsKey, {
            rankings: currentRankingsMap,
            updatedAt: nowTime
        });

        // Check if we can return a cached response.
        if (cachedResult && (nowTime - cachedResult.updatedAt < RANKING_CACHE_TTL)) {
            const match = cachedResult.rank === rank &&
                          cachedResult.totalFeeders === totalFeeders &&
                          cachedResult.uptimePercent === userFeederMetrics.uptimePercent &&
                          cachedResult.outagesCount === userFeederMetrics.outagesCount &&
                          cachedResult.avgRestoreMinutes === userFeederMetrics.avgRestoreMinutes &&
                          cachedResult.dynamicPerformanceScore === userFeederMetrics.dynamicPerformanceScore;
            if (match) {
                return res.json({
                    success: true,
                    insufficientData: false,
                    rank,
                    totalFeeders,
                    percentile,
                    band,
                    feederId: userFeederMetrics.feederId,
                    feederName: userFeederMetrics.name,
                    metrics: {
                        uptimePercent: userFeederMetrics.uptimePercent,
                        outagesCount: userFeederMetrics.outagesCount,
                        avgRestoreMinutes: userFeederMetrics.avgRestoreMinutes,
                        dynamicPerformanceScore: userFeederMetrics.dynamicPerformanceScore,
                        maintenanceCount: userFeederMetrics.maintenanceCount,
                        stabilityTrend: userFeederMetrics.stabilityTrend,
                        maxConsecutiveDaysOn: userFeederMetrics.maxConsecutiveDaysOn
                    },
                    aiInsight: cachedResult.aiInsight,
                    leaderboard: leaderboardWithMovement
                });
            }
        }

        // Generate AI analysis via Gemini
        let aiInsight = "";
        const averageUptime = Math.round(feedersWithMetrics.reduce((sum, f) => sum + f.uptimePercent, 0) / feedersWithMetrics.length);
        const averageOutages = Math.round(feedersWithMetrics.reduce((sum, f) => sum + f.outagesCount, 0) / feedersWithMetrics.length);
        const averagePerformanceScore = Math.round(feedersWithMetrics.reduce((sum, f) => sum + f.dynamicPerformanceScore, 0) / feedersWithMetrics.length);

        if (process.env.AI_RANKING_ANALYSIS_ENABLED === "true" && GEMINI_KEY && GEMINI_KEY !== "YOUR_GEMINI_API_KEY") {
            try {
                const geminiUrl = `https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash:generateContent?key=${GEMINI_KEY}`;
                const promptText = `You are the Nikola Grid Intelligence Assistant.
Analyze and explain the following ranking of a power feeder among other feeders in the same KEDCO Band ${band}.
Create a concise, user-friendly, 1-2 sentence insight about its performance. Do not use markdown tags, formatting, or bullet points.
Explain WHY the feeder achieved its current position based on the calculated metrics.

Feeder Name: ${userFeederMetrics.name}
Band: ${band}
Rank: #${rank} out of ${totalFeeders} feeders
Percentile: ${percentile}th percentile
Dynamic Performance Score: ${userFeederMetrics.dynamicPerformanceScore}/100 (Band Average: ${averagePerformanceScore})
Uptime: ${userFeederMetrics.uptimePercent}% (Band Average Uptime: ${averageUptime}%)
Outages: ${userFeederMetrics.outagesCount} outages (Band Average Outages: ${averageOutages})
Average Restoration Time: ${userFeederMetrics.avgRestoreMinutes} minutes
Maintenance Events: ${userFeederMetrics.maintenanceCount}
Stability Trend: ${userFeederMetrics.stabilityTrend}%
Consecutive Days Without Outage: ${userFeederMetrics.maxConsecutiveDaysOn}

Example Output:
"${userFeederMetrics.name} currently ranks #${rank} among Band ${band} feeders because it achieved a dynamic performance score of ${userFeederMetrics.dynamicPerformanceScore}, driven by ${userFeederMetrics.uptimePercent}% uptime and only ${userFeederMetrics.outagesCount} outages this month."`;

                const response = await axios.post(geminiUrl, {
                    contents: [
                        {
                            parts: [
                                { text: promptText }
                            ]
                        }
                    ]
                }, {
                    headers: { "Content-Type": "application/json" },
                    timeout: 8000
                });

                const text = response?.data?.candidates?.[0]?.content?.parts?.[0]?.text;
                if (text) {
                    aiInsight = text.replace(/\"/g, "").trim();
                }
            } catch (err) {
                console.error("[AI Service] Gemini ranking explanation failed:", err.message);
            }
        }

        // Fallback heuristic explanation if Gemini fails or key is missing
        if (!aiInsight) {
            if (rank === 1) {
                aiInsight = `${userFeederMetrics.name} is currently the top-performing feeder in Band ${band}, achieving a dynamic performance score of ${userFeederMetrics.dynamicPerformanceScore} with ${userFeederMetrics.uptimePercent}% uptime and only ${userFeederMetrics.outagesCount} outages.`;
            } else if (rank <= Math.ceil(totalFeeders * 0.25)) {
                aiInsight = `${userFeederMetrics.name} ranks #${rank} among Band ${band} feeders, performing in the top quartile with a dynamic performance score of ${userFeederMetrics.dynamicPerformanceScore} and above-average uptime.`;
            } else if (rank > Math.ceil(totalFeeders * 0.75)) {
                aiInsight = `${userFeederMetrics.name} currently ranks in the lower quartile (#${rank} of ${totalFeeders}) for Band ${band} with a dynamic performance score of ${userFeederMetrics.dynamicPerformanceScore} due to higher outage frequency.`;
            } else {
                aiInsight = `${userFeederMetrics.name} currently ranks #${rank} among Band ${band} feeders with a dynamic performance score of ${userFeederMetrics.dynamicPerformanceScore}, maintaining steady grid stability this month.`;
            }
        }

        // Cache the result
        rankingCache.set(cacheKey, {
            rank,
            totalFeeders,
            uptimePercent: userFeederMetrics.uptimePercent,
            outagesCount: userFeederMetrics.outagesCount,
            avgRestoreMinutes: userFeederMetrics.avgRestoreMinutes,
            dynamicPerformanceScore: userFeederMetrics.dynamicPerformanceScore,
            aiInsight,
            updatedAt: nowTime
        });

        res.json({
            success: true,
            insufficientData: false,
            rank,
            totalFeeders,
            percentile,
            band,
            feederId: userFeederMetrics.feederId,
            feederName: userFeederMetrics.name,
            metrics: {
                uptimePercent: userFeederMetrics.uptimePercent,
                outagesCount: userFeederMetrics.outagesCount,
                avgRestoreMinutes: userFeederMetrics.avgRestoreMinutes,
                dynamicPerformanceScore: userFeederMetrics.dynamicPerformanceScore,
                maintenanceCount: userFeederMetrics.maintenanceCount,
                stabilityTrend: userFeederMetrics.stabilityTrend,
                maxConsecutiveDaysOn: userFeederMetrics.maxConsecutiveDaysOn
            },
            aiInsight,
            leaderboard: leaderboardWithMovement
        });

    } catch (error) {
        console.error("Error generating feeder ranking:", error);
        res.status(500).json({ message: "Error generating feeder ranking", error: error.message });
    }
});

export default router;
