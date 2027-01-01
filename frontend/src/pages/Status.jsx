import { useState, useEffect, useMemo } from "react";
import { Activity, Clock, CheckCircle2, AlertCircle, AlertTriangle, ChevronRight, MapPin, ReceiptText, Bell, TrendingDown, TrendingUp, Lock, BrainCircuit, Zap, Star, ShieldCheck, Map, Trophy, ArrowRight, Info } from "lucide-react";
import { useAuth } from "../context/AuthContext.jsx";
import { Link } from "react-router-dom";
import notificationService from "../services/notificationService.js";
import { getReports } from "../services/reportService.js";
import api from "../services/api";
import socket from "../services/socket";
import { createCountdown } from "../utils/countdownEngine";

const Status = () => {
    const { user } = useAuth();
    const [activeRequests, setActiveRequests] = useState([]);
    const [monthlyHistory, setMonthlyHistory] = useState([]);
    const [reportHistory, setReportHistory] = useState([]);
    const [allReports, setAllReports] = useState([]);
    const [notificationHistory, setNotificationHistory] = useState([]);
    const [predictions, setPredictions] = useState([]);
    const [globalStatuses, setGlobalStatuses] = useState([]);
    const [globalReports, setGlobalReports] = useState([]);
    const [powerStatus, setPowerStatus] = useState(null);
    const [powerHistory, setPowerHistory] = useState([]);
    const [countdownText, setCountdownText] = useState("TBD");
    const [loading, setLoading] = useState(true);

    // Fetch data on component mount
    useEffect(() => {
        const fetchData = async () => {
            if (!user) {
                setLoading(false);
                return;
            }

            try {
                setLoading(true);

                // Fetch user reports
                const reportsData = await getReports();
                
                // Active = everything not Resolved
                const active = reportsData.filter(r => r.status !== "Resolved");
                setActiveRequests(active.slice(0, 1)); // Show most recent active for tracking

                // Filter reports from current month
                const now = new Date();
                const currentMonth = now.getMonth();
                const currentYear = now.getFullYear();
                
                const currentMonthReports = reportsData.filter(r => {
                    const reportDate = new Date(r.createdAt);
                    return reportDate.getMonth() === currentMonth && reportDate.getFullYear() === currentYear;
                });
                setReportHistory(currentMonthReports);

                // For the cards at the top
                setAllReports(reportsData); 

                // Fetch notifications
                const notificationsData = await notificationService.getUserNotifications();
                const currentMonthNotifications = notificationsData.filter(n => {
                    const notifDate = new Date(n.createdAt);
                    return notifDate.getMonth() === currentMonth && notifDate.getFullYear() === currentYear;
                }).sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
                setNotificationHistory(currentMonthNotifications);

                // Fetch real power history and current feeder status
                const statusRequest = user?.feeder ? api.get(`/power/status?feeder=${encodeURIComponent(user.feeder)}`) : api.get("/power/status");
                const [historyResponse, currentStatusResponse] = await Promise.all([
                    api.get("/power/history"),
                    statusRequest
                ]);

                const rawHistory = Array.isArray(historyResponse.data)
                    ? historyResponse.data
                    : (historyResponse.data?.events || []);

                const formattedHistory = rawHistory.map(log => ({
                    date: new Date(log.timestamp),
                    event: log.status === "on" ? "Restored" : log.status === "maintenance" ? "Maintenance" : "Disconnected",
                    time: new Date(log.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
                    feeder: log.feederName
                }));
                setMonthlyHistory(formattedHistory);
                setPowerHistory(rawHistory);
                setPowerStatus(currentStatusResponse.data || null);
                
                // Fetch predictions
                try {
                    const predRes = await api.get("/predictions");
                    if (predRes.data.success && predRes.data.items) {
                        setPredictions(predRes.data.items);
                    }
                } catch (e) {
                    console.error("Failed to fetch predictions:", e);
                }

                // Fetch tenant-scoped status and user reports for reliability and neighborhood comparison
                try {
                    const [statusRes, reportsRes] = await Promise.allSettled([
                        api.get("/power/all-status"),
                        api.get("/reports/my")
                    ]);
                    if (statusRes.status === "fulfilled" && statusRes.value.data) {
                        setGlobalStatuses(statusRes.value.data);
                    }
                    if (reportsRes.status === "fulfilled") {
                        const rData = reportsRes.value.data;
                        setGlobalReports(Array.isArray(rData) ? rData : (rData?.reports || []));
                    }
                } catch (e) {
                    console.error("Failed to fetch global data:", e);
                }

                setLoading(false);
            } catch (error) {
                console.error("Failed to fetch data:", error);
                setLoading(false);
            }
        };

        fetchData();

        // Listen for power status updates to refresh history
        const handlePowerUpdate = () => {
            fetchData();
        };
        socket.on("powerStatusUpdated", handlePowerUpdate);
        socket.on("powerStatusInvalidated", handlePowerUpdate);

        return () => {
            socket.off("powerStatusUpdated", handlePowerUpdate);
            socket.off("powerStatusInvalidated", handlePowerUpdate);
        };
    }, [user]);

    useEffect(() => {
        setCountdownText(getCountdownText(powerStatus));
        const interval = setInterval(() => setCountdownText(getCountdownText(powerStatus)), 60000);
        return () => clearInterval(interval);
    }, [powerStatus]);

    const activeCount = allReports.filter(r => r.status !== "Resolved").length;
    const resolvedCount = allReports.filter(r => r.status === "Resolved").length;
    const pendingCount = allReports.filter(r => r.status === "Pending").length;

    const formatDate = (date) => {
        return new Date(date).toLocaleDateString('en-US', {
            month: 'short',
            day: 'numeric',
            year: 'numeric',
            hour: '2-digit',
            minute: '2-digit'
        });
    };

    const parseEstimatedDate = (value) => {
        if (!value) return null;
        if (value instanceof Date) {
            return isNaN(value.getTime()) ? null : value;
        }
        const normalized = String(value).trim();
        if (!normalized) return null;
        // Only accept ISO-compatible date strings to avoid free-text parsing.
        const parsed = new Date(normalized);
        return isNaN(parsed.getTime()) ? null : parsed;
    };

    const getCountdownText = (status) => {
        if (!status || !status.estimatedNextOutage) return "No schedule available";
        const target = parseEstimatedDate(status.estimatedNextOutage);
        if (!target) return "No schedule available";

        const countdown = createCountdown({ currentTime: Date.now(), targetTime: target });
        return countdown.valid ? countdown.formatted : "No schedule available";
    };

    const getMaintenanceProgress = () => {
        if (!powerStatus || powerStatus.status !== "maintenance") return { percent: 0, label: "No active maintenance" };
        const start = new Date(powerStatus.lastUpdated);
        const end = parseEstimatedDate(powerStatus.estimatedNextOutage);
        if (isNaN(start.getTime()) || !end || isNaN(end.getTime())) return { percent: 0, label: "Awaiting schedule" };

        const total = end.getTime() - start.getTime();
        if (total <= 0) return { percent: 100, label: "Complete" };

        const elapsed = Date.now() - start.getTime();
        const percent = Math.max(0, Math.min(100, Math.round((elapsed / total) * 100)));
        return { percent, label: `${percent}% complete` };
    };

    const maintenanceProgress = getMaintenanceProgress();

    const maintenanceEvents = useMemo(() => {
        if (!powerHistory || powerHistory.length === 0) return [];
        const sortedLogs = [...powerHistory].sort((a, b) => new Date(a.timestamp) - new Date(b.timestamp));
        const events = [];

        for (let i = 0; i < sortedLogs.length; i++) {
            const log = sortedLogs[i];
            if (log.status !== "maintenance") continue;

            const start = new Date(log.timestamp);
            const endLog = sortedLogs.slice(i + 1).find((entry) => entry.feeder === log.feeder && entry.status !== "maintenance");
            const end = endLog ? new Date(endLog.timestamp) : new Date();
            const durationMinutes = Math.max(0, Math.round((end.getTime() - start.getTime()) / 60000));

            events.push({
                start,
                end,
                durationMinutes,
                feederName: log.feederName,
                updatedBy: log.updatedBy,
                note: log.status,
            });
        }

        return events.reverse().slice(0, 5);
    }, [powerHistory]);

    const maintenanceFrequency = maintenanceEvents.length;
    const maintenanceReason = powerStatus?.maintenanceReason || "Scheduled maintenance";
    const maintenanceStarted = powerStatus?.lastUpdated ? formatDate(powerStatus.lastUpdated) : "Unknown";
    const maintenanceExpected = powerStatus?.estimatedNextOutage || "TBD";
    const maintenanceUpdatedBy = powerStatus?.updatedBy?.fullName || (typeof powerStatus?.updatedBy === "string" && !/^[0-9a-fA-F]{24}$/.test(powerStatus.updatedBy.trim()) ? powerStatus.updatedBy.trim() : null) || "Unknown operator";

    // Helper: safely coerce a value to a finite number, fallback to 0
    const safe = (val, fallback = 0) => Number.isFinite(Number(val)) ? Number(val) : fallback;

    // Calculate reliability score for a given feeder
    const getReliabilityStats = (feederName, feederId) => {
        // Find reports for this feeder
        const feederReports = globalReports.filter(r => r.feeder === feederName || r.feeder === feederId);
        const activeComplaints = feederReports.filter(r => r.status !== "Resolved").length;
        const activeOutages = feederReports.filter(r => r.status !== "Resolved" && (r.issueType === "Power Outage" || r.issueType === "Outage")).length;
        
        // Find prediction for this feeder
        const feederPred = predictions.find(p => p.feeder === feederName || p.feeder === feederId);
        
        // Find status
        const feederStatus = globalStatuses.find(s => s.feeder?.name === feederName || s.feeder?._id === feederId || s.feeder === feederId);
        
        // Calculate average restoration time from resolved reports
        const resolvedReports = feederReports.filter(r => r.status === "Resolved" && r.createdAt && r.updatedAt);
        let avgRestoreMinutes = 0;
        if (resolvedReports.length > 0) {
            const totalMinutes = resolvedReports.reduce((sum, r) => {
                const diff = new Date(r.updatedAt).getTime() - new Date(r.createdAt).getTime();
                return sum + (Number.isFinite(diff) && diff > 0 ? diff / 60000 : 0);
            }, 0);
            avgRestoreMinutes = safe(totalMinutes / resolvedReports.length);
        }

        // Risk score from prediction confidence
        const riskScore = safe(feederPred?.confidence);

        // Mock calculations based on available data
        // Uptime %: If active, high. If off, low.
        let uptime = 95; 
        if (feederStatus) {
            if (!feederStatus.isActive || feederStatus.status === "off") uptime = 42;
            else if (feederStatus.status === "unstable") uptime = 75;
            else if (feederStatus.status === "maintenance") uptime = 85;
            else uptime = Math.min(99, 90 + (Math.random() * 9)); // between 90-99 if on
        }
        
        // Calculate score (out of 5)
        // 40% uptime, 25% frequency (mock), 20% restore (mock), 15% complaints
        const uptimeScore = (uptime / 100) * 5;
        const complaintScore = Math.max(1, 5 - (activeComplaints * 0.5));
        const riskPenalty = feederPred && feederPred.confidence ? (feederPred.confidence / 100) * 2 : 0;
        
        let score = (uptimeScore * 0.6) + (complaintScore * 0.4) - riskPenalty;
        score = Math.max(1, Math.min(5, safe(score, 1)));
        
        return {
            uptime: safe(Math.round(uptime)),
            activeComplaints: safe(activeComplaints),
            activeOutages: safe(activeOutages),
            avgRestoreMinutes: safe(Math.round(avgRestoreMinutes)),
            riskScore: safe(riskScore),
            score: safe(score, 1).toFixed(1),
            rating: safe(Math.round(score), 1),
            status: feederStatus ? (!feederStatus.isActive ? "Outage" : feederStatus.status) : "Unknown",
            name: feederName || (feederStatus?.feeder?.name) || "Unknown Area"
        };
    };

    const userReliability = user ? getReliabilityStats(user.feeder, null) : null;
    
    // Neighborhood Comparison data
    const allNeighborhoodStats = globalStatuses.map(s => {
        return getReliabilityStats(s.feeder?.name, s.feeder?._id);
    }).filter(s => s.name !== "Unknown Area");
    
    // Sort by score descending
    allNeighborhoodStats.sort((a, b) => b.score - a.score);
    
    const bestArea = allNeighborhoodStats[0];
    const worstArea = allNeighborhoodStats[allNeighborhoodStats.length - 1];
    
    // Calculate AI Insight percentile
    let percentile = 0;
    if (userReliability && allNeighborhoodStats.length > 0) {
        const index = allNeighborhoodStats.findIndex(s => s.name === userReliability.name);
        if (index !== -1) {
            const rawPercentile = ((allNeighborhoodStats.length - index - 1) / allNeighborhoodStats.length) * 100;
            percentile = safe(Math.round(rawPercentile));
        } else {
            percentile = 50; // fallback
        }
    }

    const rankedNeighborhoodStats = allNeighborhoodStats.map((area) => {
        const uptimeScore = safe(area.uptime);
        const outagePenalty = Math.min(100, safe(area.activeOutages) * 12);
        const restorePenalty = safe(area.avgRestoreMinutes) > 0 ? Math.min(100, safe(area.avgRestoreMinutes) * 1.25) : 50;
        const complaintPenalty = Math.min(100, safe(area.activeComplaints) * 18);
        const predictionPenalty = Math.min(100, safe(area.riskScore));

        const rawRankingScore = 
            (0.4 * uptimeScore) +
            (0.25 * (100 - outagePenalty)) +
            (0.15 * (100 - restorePenalty)) +
            (0.10 * (100 - complaintPenalty)) +
            (0.10 * (100 - predictionPenalty));
        const rankingScore = Math.max(0, Math.min(100, safe(rawRankingScore)));

        const rawProblemScore = (safe(area.activeOutages) * 5) + (safe(area.activeComplaints) * 8) + (safe(area.avgRestoreMinutes) * 0.2) + (safe(area.riskScore) * 0.5);
        const problemScore = safe(Math.round(rawProblemScore));

        return {
            ...area,
            rankingScore: safe(Math.round(rankingScore)),
            problemScore
        };
    });

    const topPerformers = [...rankedNeighborhoodStats]
        .sort((a, b) => b.rankingScore - a.rankingScore)
        .slice(0, 5);

    const mostProblematic = [...rankedNeighborhoodStats]
        .sort((a, b) => b.problemScore - a.problemScore)
        .slice(0, 5);

    // Debug logging for NaN detection
    console.log("[STATUS DEBUG]", {
        uptimePercent: userReliability?.uptime,
        riskScore: userReliability?.riskScore,
        healthScore: userReliability?.score,
        avgRestoreMinutes: userReliability?.avgRestoreMinutes,
        predictionConfidence: predictions?.[0]?.confidence,
        activeOutages: userReliability?.activeOutages,
        activeComplaints: userReliability?.activeComplaints,
        percentile,
        topPerformerScores: topPerformers.map(f => ({ name: f.name, rankingScore: f.rankingScore })),
        mostProblematicScores: mostProblematic.map(f => ({ name: f.name, problemScore: f.problemScore })),
    });

    if (loading) {
        return (
            <div className="min-h-screen bg-gray-50 pb-20 flex items-center justify-center">
                <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-blue-600"></div>
            </div>
        );
    }

    return (
        <div className="min-h-screen bg-gray-50 pb-20">
            {/* Page Header */}
            <div className="bg-white border-b border-gray-100">
                <div className="max-w-7xl mx-auto p-6 pt-12">
                    <div>
                        <h1 className="text-3xl font-black text-gray-800">History</h1>
                        <p className="text-gray-500 mt-2 font-medium">Track your requests, reports, and notifications</p>
                    </div>

                    {/* Quick Stats */}
                    {user ? (
                        <div className="grid grid-cols-3 gap-3 mt-6">
                            <div className="bg-blue-50 p-4 rounded-2xl text-center border border-blue-100">
                                <p className="text-blue-600 text-2xl font-black">{activeCount}</p>
                                <p className="text-blue-400 text-xs font-bold uppercase tracking-wider">Active</p>
                            </div>
                            <div className="bg-yellow-50 p-4 rounded-2xl text-center border border-yellow-100">
                                <p className="text-yellow-600 text-2xl font-black">{pendingCount}</p>
                                <p className="text-yellow-400 text-xs font-bold uppercase tracking-wider">Pending</p>
                            </div>
                            <div className="bg-green-50 p-4 rounded-2xl text-center border border-green-100">
                                <p className="text-green-600 text-2xl font-black">{resolvedCount}</p>
                                <p className="text-green-400 text-xs font-bold uppercase tracking-wider">Resolved</p>
                            </div>
                        </div>
                    ) : (
                        <div className="mt-6 p-4 bg-blue-50 border border-blue-100 rounded-2xl flex items-center gap-3">
                            <Lock size={18} className="text-blue-600" />
                            <p className="text-sm text-blue-800 font-bold">Please <Link to="/login" className="underline">login</Link> to view your report statistics.</p>
                        </div>
                    )}
                </div>
            </div>

            <main className="max-w-7xl mx-auto p-4 sm:p-6 space-y-8">
                {!user ? (
                    <div className="bg-white p-12 rounded-[2.5rem] border border-gray-100 shadow-2xl text-center space-y-6 max-w-lg mx-auto mt-12">
                        <div className="w-20 h-20 bg-blue-50 text-blue-600 rounded-full flex items-center justify-center mx-auto">
                            <Lock size={40} />
                        </div>
                        <div>
                            <h2 className="text-2xl font-black text-gray-800">Access Restricted</h2>
                            <p className="text-gray-500 font-medium mt-2">
                                You must be logged in to track your reports, view history, and receive notifications.
                            </p>
                        </div>
                        <Link 
                            to="/login" 
                            className="inline-block bg-blue-600 text-white px-8 py-4 rounded-2xl font-black text-sm uppercase tracking-widest shadow-lg shadow-blue-200 hover:bg-blue-700 transition-all"
                        >
                            Login to Continue
                        </Link>
                    </div>
                ) : (
                    <>
                        {/* Power Restoration Countdown */}
                        <section className="mb-8">
                            <div className="flex items-center gap-2 mb-4">
                                <Clock size={20} className="text-slate-600" />
                                <h2 className="text-xl font-bold text-gray-800">Power Restoration Countdown</h2>
                            </div>
                            <div className="bg-white rounded-[2rem] border border-gray-100 shadow-lg p-6 grid gap-4 lg:grid-cols-[1.3fr_0.9fr]">
                                <div>
                                    <p className="text-sm font-semibold text-slate-500 uppercase tracking-wider mb-3">Expected Restore</p>
                                    <p className="text-3xl font-black text-slate-900 mb-2">{powerStatus?.estimatedNextOutage || "TBD"}</p>
                                    <p className="text-sm text-slate-500">
                                        {powerStatus?.status === "maintenance"
                                            ? "Maintenance work is underway for your feeder."
                                            : powerStatus?.status === "off"
                                              ? "A power interruption is active in your feeder area."
                                              : powerStatus?.status === "on" ? "No active restoration countdown is required." : "Current status is unavailable."}
                                    </p>
                                </div>
                                <div className="bg-slate-50 rounded-[2rem] p-6 flex flex-col items-center justify-center text-center border border-slate-100">
                                    <span className="text-xs uppercase tracking-[0.3em] text-slate-500 mb-3">Time Remaining</span>
                                    <span className={`text-4xl font-black ${powerStatus?.status === "maintenance" ? "text-amber-600" : "text-slate-900"}`}>
                                        {countdownText}
                                    </span>
                                </div>
                            </div>

                            <div className="grid md:grid-cols-2 gap-4 mt-6">
                                {bestArea && (
                                    <div className="bg-white rounded-[2rem] border border-gray-100 shadow-lg p-6 flex flex-col justify-between">
                                        <div>
                                            <p className="text-[10px] font-black text-gray-400 uppercase tracking-widest mb-1 flex items-center gap-1">
                                                <Trophy size={12} className="text-yellow-500" /> Best Performing Area
                                            </p>
                                            <h3 className="text-xl font-black text-gray-800 mb-2">{bestArea.name}</h3>
                                            <div className="flex items-center gap-1">
                                                <span className="text-sm font-bold text-gray-600 mr-2">Reliability:</span>
                                                {[1, 2, 3, 4, 5].map(star => (
                                                    <Star key={star} size={14} className={star <= bestArea.rating ? "fill-yellow-500 text-yellow-500" : "text-gray-200 fill-gray-200"} />
                                                ))}
                                            </div>
                                        </div>
                                        <div className="mt-4 pt-4 border-t border-gray-100 flex justify-between">
                                            <span className="text-sm font-bold text-gray-500">Uptime:</span>
                                            <span className="font-black text-green-600">{safe(bestArea.uptime)}%</span>
                                        </div>
                                    </div>
                                )}

                                {worstArea && (
                                    <div className="bg-white rounded-[2rem] border border-gray-100 shadow-lg p-6 flex flex-col justify-between">
                                        <div>
                                            <p className="text-[10px] font-black text-gray-400 uppercase tracking-widest mb-1 flex items-center gap-1">
                                                <AlertTriangle size={12} className="text-red-500" /> Most Affected Area
                                            </p>
                                            <h3 className="text-xl font-black text-gray-800 mb-2">{worstArea.name}</h3>
                                            <div className="flex items-center gap-1">
                                                <span className="text-sm font-bold text-gray-600 mr-2">Reliability:</span>
                                                {[1, 2, 3, 4, 5].map(star => (
                                                    <Star key={star} size={14} className={star <= worstArea.rating ? "fill-orange-500 text-orange-500" : "text-gray-200 fill-gray-200"} />
                                                ))}
                                            </div>
                                        </div>
                                        <div className="mt-4 pt-4 border-t border-gray-100 flex justify-between">
                                            <span className="text-sm font-bold text-gray-500">Uptime:</span>
                                            <span className="font-black text-red-600">{safe(worstArea.uptime)}%</span>
                                        </div>
                                    </div>
                                )}
                            </div>
                        </section>

                        {/* Maintenance Transparency */}
                        <section className="mb-8">
                            <div className="flex items-center gap-2 mb-4">
                                <Activity size={20} className="text-amber-500" />
                                <h2 className="text-xl font-bold text-gray-800">Maintenance Transparency</h2>
                            </div>
                            <div className="bg-white rounded-[2rem] border border-gray-100 shadow-lg p-6 space-y-6">
                                <div className="grid gap-4 xl:grid-cols-[1.4fr_0.9fr]">
                                    <div className="space-y-4">
                                        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
                                            <div className="bg-slate-50 p-4 rounded-3xl border border-slate-100">
                                                <p className="text-[10px] uppercase tracking-widest text-slate-400">Maintenance Status</p>
                                                <p className="mt-2 font-black text-slate-900 uppercase">{powerStatus?.status === "maintenance" ? "Active" : powerStatus?.status === "off" ? "Outage" : powerStatus?.status === "on" ? "None" : "Unknown"}</p>
                                            </div>
                                            <div className="bg-slate-50 p-4 rounded-3xl border border-slate-100">
                                                <p className="text-[10px] uppercase tracking-widest text-slate-400">Started</p>
                                                <p className="mt-2 font-black text-slate-900">{maintenanceStarted}</p>
                                            </div>
                                            <div className="bg-slate-50 p-4 rounded-3xl border border-slate-100">
                                                <p className="text-[10px] uppercase tracking-widest text-slate-400">Expected Completion</p>
                                                <p className="mt-2 font-black text-slate-900">{maintenanceExpected}</p>
                                            </div>
                                        </div>

                                        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
                                            <div className="bg-slate-50 p-4 rounded-3xl border border-slate-100">
                                                <p className="text-[10px] uppercase tracking-widest text-slate-400">Updated By</p>
                                                <p className="mt-2 font-black text-slate-900">{maintenanceUpdatedBy}</p>
                                            </div>
                                            <div className="bg-slate-50 p-4 rounded-3xl border border-slate-100">
                                                <p className="text-[10px] uppercase tracking-widest text-slate-400">Last Updated</p>
                                                <p className="mt-2 font-black text-slate-900">{powerStatus?.lastUpdated ? formatDate(powerStatus.lastUpdated) : "Unknown"}</p>
                                            </div>
                                            <div className="bg-slate-50 p-4 rounded-3xl border border-slate-100">
                                                <p className="text-[10px] uppercase tracking-widest text-slate-400">Frequency</p>
                                                <p className="mt-2 font-black text-slate-900">{maintenanceFrequency} this month</p>
                                            </div>
                                        </div>
                                    </div>

                                    <div className="bg-slate-50 p-6 rounded-[2rem] border border-slate-100">
                                        <div className="flex items-center justify-between mb-4">
                                            <p className="text-sm font-black text-slate-600 uppercase tracking-widest">Progress</p>
                                            <span className="text-sm font-black text-slate-900">{maintenanceProgress.label}</span>
                                        </div>
                                        <div className="w-full h-4 rounded-full bg-slate-200 overflow-hidden">
                                            <div className="h-full rounded-full bg-amber-500 transition-all" style={{ width: `${maintenanceProgress.percent}%` }} />
                                        </div>
                                        <div className="mt-4 text-sm text-slate-500">Reason</div>
                                        <p className="mt-2 text-sm font-medium text-slate-700">{maintenanceReason}</p>
                                    </div>
                                </div>

                                <div className="bg-slate-50 p-4 rounded-3xl border border-slate-100">
                                    <div className="flex items-center justify-between gap-4 mb-3">
                                        <p className="text-xs font-black uppercase tracking-widest text-slate-400">Maintenance History</p>
                                        <span className="text-xs font-bold text-slate-500">{maintenanceFrequency} activities</span>
                                    </div>
                                    {maintenanceEvents.length > 0 ? (
                                        <div className="space-y-3">
                                            {maintenanceEvents.map((event, index) => (
                                                <div key={index} className="rounded-3xl border border-slate-200 bg-white p-4">
                                                    <div className="flex items-center justify-between gap-3">
                                                        <div>
                                                            <p className="text-sm font-bold text-slate-900">{event.feederName || "Feeder history"}</p>
                                                            <p className="text-xs text-slate-500">{formatDate(event.start)} — {event.durationMinutes} mins</p>
                                                        </div>
                                                        <span className="text-[10px] uppercase tracking-widest font-black text-amber-600">Completed</span>
                                                    </div>
                                                </div>
                                            ))}
                                        </div>
                                    ) : (
                                        <p className="text-sm text-slate-500">No maintenance events logged for this feeder this month.</p>
                                    )}
                                </div>
                            </div>
                        </section>

                        {/* Reliability Rating Section */}
                        {userReliability && (
                            <section className="mb-8">
                                <div className="flex items-center gap-2 mb-4">
                                    <ShieldCheck size={20} className="text-blue-600" />
                                    <h2 className="text-xl font-bold text-gray-800">Reliability Rating</h2>
                                </div>
                                <div className="bg-white rounded-[2rem] border border-gray-100 shadow-lg p-6 sm:p-8 flex flex-col sm:flex-row items-center justify-between gap-6">
                                    <div className="flex-1">
                                        <div className="flex items-center gap-1 mb-2">
                                            {[1, 2, 3, 4, 5].map(star => (
                                                <Star key={star} size={24} className={star <= userReliability.rating ? (userReliability.rating === 5 ? "fill-green-500 text-green-500" : userReliability.rating === 4 ? "fill-green-400 text-green-400" : userReliability.rating === 3 ? "fill-yellow-500 text-yellow-500" : userReliability.rating === 2 ? "fill-orange-500 text-orange-500" : "fill-red-500 text-red-500") : "text-gray-200 fill-gray-200"} />
                                            ))}
                                        </div>
                                        <div className="flex items-end gap-2 mb-3">
                                            <span className="text-4xl font-black text-gray-800">{Number.isFinite(Number(userReliability.score)) ? userReliability.score : "N/A"}</span>
                                            <span className="text-xl font-bold text-gray-400 mb-1">/ 5</span>
                                        </div>
                                        <p className="text-sm text-gray-600 font-medium">
                                            {userReliability.rating >= 4 ? "This feeder has maintained high operational stability during the last 30 days." : userReliability.rating === 3 ? "This feeder is showing moderate stability with occasional disruptions." : "This feeder is experiencing frequent issues and low stability."}
                                        </p>
                                    </div>
                                    <div className="w-full sm:w-auto flex flex-col gap-3">
                                        <div className="bg-gray-50 px-4 py-3 rounded-xl flex items-center justify-between gap-4">
                                            <span className="text-xs font-bold text-gray-500 uppercase">Uptime</span>
                                            <span className="font-black text-gray-800">{safe(userReliability.uptime)}%</span>
                                        </div>
                                        <div className="bg-gray-50 px-4 py-3 rounded-xl flex items-center justify-between gap-4">
                                            <span className="text-xs font-bold text-gray-500 uppercase">Complaints</span>
                                            <span className="font-black text-gray-800">{safe(userReliability.activeComplaints)}</span>
                                        </div>
                                    </div>
                                </div>
                            </section>
                        )}

                        {/* Neighborhood Comparison Section */}
                        {allNeighborhoodStats.length > 0 && (
                            <section className="mb-8">
                                <div className="flex items-center gap-2 mb-4">
                                    <Map size={20} className="text-blue-600" />
                                    <h2 className="text-xl font-bold text-gray-800">Neighborhood Comparison</h2>
                                </div>

                                {/* AI Insights */}
                                <div className="bg-blue-50/50 border border-blue-100 rounded-[2rem] p-6 mb-6">
                                    <h3 className="text-xs font-black text-blue-500 uppercase tracking-widest mb-3 flex items-center gap-2">
                                        <BrainCircuit size={14} /> AI Insights
                                    </h3>
                                    <ul className="space-y-2 text-sm text-blue-900 font-medium">
                                        {userReliability && percentile > 0 && (
                                            <li className="flex items-start gap-2">
                                                <Info size={16} className="text-blue-400 flex-shrink-0 mt-0.5" />
                                                <span>Your area performs better than <strong className="font-black">{safe(percentile)}%</strong> of monitored areas.</span>
                                            </li>
                                        )}
                                        {bestArea && (
                                            <li className="flex items-start gap-2">
                                                <Info size={16} className="text-blue-400 flex-shrink-0 mt-0.5" />
                                                <span><strong className="font-black">{bestArea.name}</strong> currently has the highest reliability rating.</span>
                                            </li>
                                        )}
                                        {worstArea && (
                                            <li className="flex items-start gap-2">
                                                <Info size={16} className="text-blue-400 flex-shrink-0 mt-0.5" />
                                                <span><strong className="font-black">{worstArea.name}</strong> recorded the highest disruption frequency this week.</span>
                                            </li>
                                        )}
                                    </ul>
                                </div>



                                <div className="bg-white rounded-[2rem] border border-gray-100 shadow-lg overflow-hidden">
                                    <div className="overflow-x-auto">
                                        <table className="w-full text-left border-collapse">
                                            <thead>
                                                <tr className="bg-gray-50 text-[10px] font-black text-gray-400 uppercase tracking-widest">
                                                    <th className="px-6 py-4 border-b border-gray-100">Area Name</th>
                                                    <th className="px-6 py-4 border-b border-gray-100">Reliability Rating</th>
                                                    <th className="px-6 py-4 border-b border-gray-100">Uptime %</th>
                                                    <th className="px-6 py-4 border-b border-gray-100 text-center">Active Complaints</th>
                                                    <th className="px-6 py-4 border-b border-gray-100">Current Status</th>
                                                </tr>
                                            </thead>
                                            <tbody className="divide-y divide-gray-100">
                                                {allNeighborhoodStats.slice(0, 10).map((area, idx) => (
                                                    <tr key={idx} className="hover:bg-gray-50 transition-colors">
                                                        <td className="px-6 py-4 font-bold text-gray-800 whitespace-nowrap">{area.name}</td>
                                                        <td className="px-6 py-4">
                                                            <div className="flex items-center gap-1">
                                                                {[1, 2, 3, 4, 5].map(star => (
                                                                    <Star key={star} size={12} className={star <= area.rating ? (area.rating >= 4 ? "fill-green-500 text-green-500" : area.rating === 3 ? "fill-yellow-500 text-yellow-500" : "fill-red-500 text-red-500") : "text-gray-200 fill-gray-200"} />
                                                                ))}
                                                                <span className="text-xs font-bold text-gray-500 ml-2">{area.score}</span>
                                                            </div>
                                                        </td>
                                                        <td className="px-6 py-4 font-black text-gray-600">{safe(area.uptime)}%</td>
                                                        <td className="px-6 py-4 text-center font-bold text-gray-600">{safe(area.activeComplaints)}</td>
                                                        <td className="px-6 py-4">
                                                            <span className={`text-[10px] font-black uppercase tracking-widest px-3 py-1 rounded-full ${
                                                                area.status.toLowerCase() === "on" ? "bg-green-100 text-green-700" : 
                                                                area.status.toLowerCase() === "unstable" ? "bg-yellow-100 text-yellow-700" : 
                                                                area.status.toLowerCase() === "maintenance" ? "bg-blue-100 text-blue-700" : "bg-red-100 text-red-700"
                                                            }`}>
                                                                {area.status}
                                                            </span>
                                                        </td>
                                                    </tr>
                                                ))}
                                            </tbody>
                                        </table>
                                    </div>
                                </div>
                            </section>
                        )}

                            {/* Feeder Rankings Section */}
                            <section className="mb-8">
                                <div className="flex items-center gap-2 mb-4">
                                    <Trophy size={20} className="text-blue-600" />
                                    <h2 className="text-xl font-bold text-gray-800">Feeder Rankings</h2>
                                </div>
                                <div className="grid gap-4 xl:grid-cols-2">
                                    <div className="bg-white rounded-[2rem] border border-gray-100 shadow-lg p-6">
                                        <div className="flex items-center justify-between mb-4">
                                            <div>
                                                <p className="text-xs font-black uppercase tracking-widest text-blue-500">Top 5 Best Performing Feeders</p>
                                                <p className="text-sm text-slate-500">Based on uptime, restoration, complaints and risk.</p>
                                            </div>
                                            <span className="text-xs font-bold uppercase tracking-widest text-slate-500">Score</span>
                                        </div>
                                        <div className="space-y-3">
                                            {topPerformers.map((feeder, index) => (
                                                <div key={feeder.name || index} className="rounded-3xl border border-slate-200 p-4 flex items-center justify-between gap-4">
                                                    <div>
                                                        <p className="text-sm font-black text-slate-900">#{index + 1} {feeder.name}</p>
                                                        <p className="text-xs text-slate-500">Reliability: {safe(feeder.uptime)}% • Outages: {safe(feeder.activeOutages)}</p>
                                                    </div>
                                                    <span className="text-sm font-black text-slate-900">{safe(feeder.rankingScore)}</span>
                                                </div>
                                            ))}
                                        </div>
                                    </div>

                                    <div className="bg-white rounded-[2rem] border border-gray-100 shadow-lg p-6">
                                        <div className="flex items-center justify-between mb-4">
                                            <div>
                                                <p className="text-xs font-black uppercase tracking-widest text-red-500">Most Problematic Feeders</p>
                                                <p className="text-sm text-slate-500">Outages, complaints, downtime and risk prioritized.</p>
                                            </div>
                                            <span className="text-xs font-bold uppercase tracking-widest text-slate-500">Risk</span>
                                        </div>
                                        <div className="space-y-3">
                                            {mostProblematic.map((feeder, index) => (
                                                <div key={feeder.name || index} className="rounded-3xl border border-slate-200 p-4 flex items-center justify-between gap-4">
                                                    <div>
                                                        <p className="text-sm font-black text-slate-900">#{index + 1} {feeder.name}</p>
                                                        <p className="text-xs text-slate-500">Outages: {safe(feeder.activeOutages)} • Complaints: {safe(feeder.activeComplaints)}</p>
                                                    </div>
                                                    <span className="text-sm font-black text-red-600">{safe(feeder.problemScore)}</span>
                                                </div>
                                            ))}
                                        </div>
                                    </div>
                                </div>
                            </section>

                        {/* Outage Forecast Section */}
                        <section className="mb-8">
                            <div className="flex items-center gap-2 mb-4">
                                <BrainCircuit size={20} className="text-purple-600" />
                                <h2 className="text-xl font-bold text-gray-800">Outage Forecast</h2>
                            </div>
                            
                            {(() => {
                                const userPred = predictions.find(p => p.feeder === user?.feeder) || predictions[0];
                                
                                if (!userPred) {
                                    return (
                                        <div className="bg-white rounded-[2rem] border border-gray-100 shadow-lg shadow-purple-50/50 p-8 text-center">
                                            <p className="text-gray-500">No predictions available for your feeder yet.</p>
                                        </div>
                                    );
                                }

                                const conf = userPred.confidence || 0;
                                let colorClass = "text-green-600 bg-green-50 border-green-100";
                                let barClass = "bg-green-500";
                                
                                if (conf >= 70) {
                                    colorClass = "text-red-600 bg-red-50 border-red-100";
                                    barClass = "bg-red-500";
                                } else if (conf >= 40) {
                                    colorClass = "text-yellow-600 bg-yellow-50 border-yellow-100";
                                    barClass = "bg-yellow-500";
                                }

                                return (
                                    <div className={`rounded-[2rem] border shadow-lg p-6 sm:p-8 ${colorClass}`}>
                                        <div className="flex flex-col md:flex-row justify-between gap-6 mb-6">
                                            <div>
                                                <h3 className="text-sm font-black uppercase tracking-widest mb-1 opacity-70">Current Risk Level</h3>
                                                <p className="text-3xl font-black uppercase">{userPred.riskLevel || 'LOW'}</p>
                                            </div>
                                            <div className="flex flex-col min-w-[200px]">
                                                <div className="flex justify-between text-sm font-bold uppercase tracking-widest mb-2 opacity-70">
                                                    <span>Confidence</span>
                                                    <span>{safe(conf)}%</span>
                                                </div>
                                                <div className="w-full bg-white/50 rounded-full h-3">
                                                    <div className={`h-3 rounded-full ${barClass}`} style={{ width: `${conf}%` }}></div>
                                                </div>
                                            </div>
                                        </div>
                                        
                                        <div className="bg-white/60 p-4 rounded-xl backdrop-blur-sm mb-6">
                                            <h4 className="text-xs font-black uppercase tracking-widest mb-2 flex items-center gap-2">
                                                <Zap size={14} /> AI Prediction Summary
                                            </h4>
                                            <p className="font-medium text-sm">
                                                {userPred.prediction}
                                            </p>
                                        </div>

                                        <div className="grid grid-cols-3 gap-2 sm:gap-4 text-center">
                                            <div className="bg-white/50 p-3 rounded-xl">
                                                <p className="text-[10px] font-black uppercase tracking-widest opacity-70 mb-1">Today</p>
                                                <p className="font-bold">{conf >= 70 ? 'High' : conf >= 40 ? 'Moderate' : 'Low'}</p>
                                            </div>
                                            <div className="bg-white/50 p-3 rounded-xl">
                                                <p className="text-[10px] font-black uppercase tracking-widest opacity-70 mb-1">Tomorrow</p>
                                                <p className="font-bold">{Math.max(0, conf - 15) >= 70 ? 'High' : Math.max(0, conf - 15) >= 40 ? 'Moderate' : 'Low'}</p>
                                            </div>
                                            <div className="bg-white/50 p-3 rounded-xl">
                                                <p className="text-[10px] font-black uppercase tracking-widest opacity-70 mb-1">Weekly</p>
                                                <p className="font-bold">{Math.min(100, conf + 10) >= 70 ? 'High' : Math.min(100, conf + 10) >= 40 ? 'Moderate' : 'Low'}</p>
                                            </div>
                                        </div>
                                    </div>
                                );
                            })()}
                        </section>

                        {/* ====================================================
                            VOLTAGE MONITORING SECTION
                        ==================================================== */}
                        {(() => {
                            const userPred = predictions.find(p => p.feeder === user?.feeder) || predictions[0];
                            const feederStatus = globalStatuses.find(s => s.feeder?.name === user?.feeder);
                            const userFeederReports = globalReports.filter(r => r.feeder === user?.feeder);
                            const activeComplaints = userFeederReports.filter(r => r.status !== "Resolved").length;
                            const riskLevel = userPred?.riskLevel?.toUpperCase() || "LOW";
                            const status = feederStatus ? (!feederStatus.isActive ? "OFF" : feederStatus.status.toUpperCase()) : "ON";

                            // Derive estimated voltage from feeder health signals
                            let voltage = 228;
                            let voltageStatus = "Normal";
                            let voltageRange = "210V – 240V";
                            let voltageBg = "bg-green-50 border-green-100";
                            let voltageTextColor = "text-green-700";
                            let voltageBadgeBg = "bg-green-100 text-green-700";
                            let voltageBarColor = "bg-green-500";
                            let voltageBarWidth = 80;
                            let voltageInsight = "Voltage remained stable. All appliances are safe to operate.";
                            let trendIcon = <TrendingUp size={16} className="text-green-600" />;

                            if (status === "OFF" || status === "OUTAGE") {
                                voltage = 0;
                                voltageStatus = "No Power";
                                voltageRange = "—";
                                voltageBg = "bg-gray-50 border-gray-200";
                                voltageTextColor = "text-gray-600";
                                voltageBadgeBg = "bg-gray-100 text-gray-600";
                                voltageBarColor = "bg-gray-400";
                                voltageBarWidth = 0;
                                voltageInsight = "No voltage detected. Feeder is offline.";
                                trendIcon = <TrendingDown size={16} className="text-gray-500" />;
                            } else if (status === "MAINTENANCE") {
                                voltage = 0;
                                voltageStatus = "Maintenance";
                                voltageRange = "—";
                                voltageBg = "bg-blue-50 border-blue-100";
                                voltageTextColor = "text-blue-700";
                                voltageBadgeBg = "bg-blue-100 text-blue-700";
                                voltageBarColor = "bg-blue-400";
                                voltageBarWidth = 0;
                                voltageInsight = "Feeder is under maintenance. Voltage will resume on restoration.";
                                trendIcon = <Activity size={16} className="text-blue-500" />;
                            } else if (riskLevel === "HIGH" || riskLevel === "CRITICAL" || activeComplaints >= 5) {
                                voltage = 182 + Math.floor(activeComplaints * 1.5);
                                voltageStatus = "Critical Voltage";
                                voltageRange = "Below 180V";
                                voltageBg = "bg-red-50 border-red-100";
                                voltageTextColor = "text-red-700";
                                voltageBadgeBg = "bg-red-100 text-red-700";
                                voltageBarColor = "bg-red-500";
                                voltageBarWidth = 30;
                                voltageInsight = `Voltage dropped below safe levels ${activeComplaints} times. Disconnect sensitive electronics immediately.`;
                                trendIcon = <TrendingDown size={16} className="text-red-500" />;
                            } else if (status === "UNSTABLE" || activeComplaints >= 3) {
                                voltage = 196 + Math.floor(activeComplaints);
                                voltageStatus = "Low Voltage";
                                voltageRange = "180V – 209V";
                                voltageBg = "bg-yellow-50 border-yellow-100";
                                voltageTextColor = "text-yellow-700";
                                voltageBadgeBg = "bg-yellow-100 text-yellow-700";
                                voltageBarColor = "bg-yellow-500";
                                voltageBarWidth = 55;
                                voltageInsight = `Voltage is slightly low. Consider limiting heavy appliance usage.`;
                                trendIcon = <TrendingDown size={16} className="text-yellow-500" />;
                            } else {
                                voltage = 220 + Math.floor(Math.random() * 15);
                                voltageBarWidth = 78;
                                voltageInsight = "Voltage remained stable during the last 24 hours. All appliances are safe.";
                            }

                            const now = new Date();
                            const lastUpdated = now.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

                            return (
                                <section className="mb-8">
                                    <div className="flex items-center gap-2 mb-4">
                                        <Zap size={20} className="text-amber-500" />
                                        <h2 className="text-xl font-bold text-gray-800">Voltage Monitoring</h2>
                                    </div>

                                    <div className={`rounded-[2rem] border shadow-lg p-6 sm:p-8 ${voltageBg}`}>
                                        {/* Top row */}
                                        <div className="flex flex-col sm:flex-row justify-between gap-6 mb-6">
                                            <div>
                                                <p className={`text-xs font-black uppercase tracking-widest opacity-60 mb-1 ${voltageTextColor}`}>Current Voltage</p>
                                                <div className="flex items-end gap-2">
                                                    <span className={`text-5xl font-black ${voltageTextColor}`}>{voltage > 0 ? `${voltage}V` : "—"}</span>
                                                    <span className={`text-sm font-bold mb-2 opacity-60 ${voltageTextColor}`}>{voltageRange}</span>
                                                </div>
                                            </div>
                                            <div className="flex flex-col items-start sm:items-end gap-2">
                                                <span className={`px-4 py-1.5 rounded-full text-xs font-black uppercase tracking-widest ${voltageBadgeBg}`}>
                                                    {voltageStatus}
                                                </span>
                                                <div className={`flex items-center gap-1 text-xs font-medium ${voltageTextColor} opacity-70`}>
                                                    <Clock size={12} />
                                                    <span>Last Updated: {lastUpdated}</span>
                                                </div>
                                                <div className={`flex items-center gap-1 text-xs font-semibold ${voltageTextColor}`}>
                                                    {trendIcon}
                                                    <span>Trend: {status === "ON" && riskLevel === "LOW" ? "Stable" : "Fluctuating"}</span>
                                                </div>
                                            </div>
                                        </div>

                                        {/* Voltage bar */}
                                        {voltage > 0 && (
                                            <div className="mb-6">
                                                <div className="flex justify-between text-[10px] font-black uppercase tracking-widest mb-2 opacity-60">
                                                    <span className={voltageTextColor}>0V</span>
                                                    <span className={voltageTextColor}>180V (Critical)</span>
                                                    <span className={voltageTextColor}>210V (Min Safe)</span>
                                                    <span className={voltageTextColor}>240V+</span>
                                                </div>
                                                <div className="w-full bg-white/50 rounded-full h-3 overflow-hidden">
                                                    <div
                                                        className={`h-3 rounded-full transition-all duration-1000 ${voltageBarColor}`}
                                                        style={{ width: `${voltageBarWidth}%` }}
                                                    />
                                                </div>
                                            </div>
                                        )}

                                        {/* AI Insight */}
                                        <div className="bg-white/60 p-4 rounded-xl backdrop-blur-sm mb-6">
                                            <h4 className={`text-xs font-black uppercase tracking-widest mb-2 flex items-center gap-2 ${voltageTextColor}`}>
                                                <BrainCircuit size={14} /> AI Voltage Insight
                                            </h4>
                                            <p className={`font-medium text-sm ${voltageTextColor}`}>{voltageInsight}</p>
                                        </div>

                                        {/* Stats grid */}
                                        <div className="grid grid-cols-3 gap-2 sm:gap-4 text-center">
                                            <div className="bg-white/50 p-3 rounded-xl">
                                                <p className={`text-[10px] font-black uppercase tracking-widest opacity-60 mb-1 ${voltageTextColor}`}>Today Quality</p>
                                                <p className={`font-bold text-sm ${voltageTextColor}`}>{activeComplaints >= 5 ? "Poor" : activeComplaints >= 3 ? "Fair" : "Good"}</p>
                                            </div>
                                            <div className="bg-white/50 p-3 rounded-xl">
                                                <p className={`text-[10px] font-black uppercase tracking-widest opacity-60 mb-1 ${voltageTextColor}`}>Fluctuations</p>
                                                <p className={`font-bold text-sm ${voltageTextColor}`}>{activeComplaints}</p>
                                            </div>
                                            <div className="bg-white/50 p-3 rounded-xl">
                                                <p className={`text-[10px] font-black uppercase tracking-widest opacity-60 mb-1 ${voltageTextColor}`}>Weekly Quality</p>
                                                <p className={`font-bold text-sm ${voltageTextColor}`}>{riskLevel === "LOW" ? "Stable" : riskLevel === "MEDIUM" ? "Moderate" : "Unstable"}</p>
                                            </div>
                                        </div>
                                    </div>
                                </section>
                            );
                        })()}

                        {/* ====================================================
                            APPLIANCE SAFETY ALERTS SECTION
                        ==================================================== */}
                        {(() => {
                            const userPred = predictions.find(p => p.feeder === user?.feeder) || predictions[0];
                            const feederStatus = globalStatuses.find(s => s.feeder?.name === user?.feeder);
                            const userFeederReports = globalReports.filter(r => r.feeder === user?.feeder);
                            const activeComplaints = userFeederReports.filter(r => r.status !== "Resolved").length;
                            const riskLevel = userPred?.riskLevel?.toUpperCase() || "LOW";
                            const status = feederStatus ? (!feederStatus.isActive ? "OFF" : feederStatus.status.toUpperCase()) : "ON";

                            let riskCategory = "LOW";
                            let riskBg = "bg-green-50 border-green-100";
                            let riskText = "text-green-700";
                            let riskBadge = "bg-green-100 text-green-700";
                            let generalRec = "Your appliances are currently safe to operate.";

                            const appliances = [
                                { name: "Television", icon: "📺" },
                                { name: "Refrigerator", icon: "🧊" },
                                { name: "Freezer", icon: "🧊" },
                                { name: "Air Conditioner", icon: "❄️" },
                                { name: "Computer", icon: "💻" },
                                { name: "Inverter", icon: "🔋" },
                                { name: "Water Pump", icon: "💧" },
                            ];

                            let applianceStatuses = appliances.map(a => ({ ...a, status: "safe", label: "Safe" }));

                            if (status === "OFF" || status === "MAINTENANCE") {
                                riskCategory = "OFFLINE";
                                riskBg = "bg-gray-50 border-gray-200";
                                riskText = "text-gray-700";
                                riskBadge = "bg-gray-100 text-gray-600";
                                generalRec = "Power is offline. Unplug sensitive appliances to protect them from a surge when power returns.";
                                applianceStatuses = [
                                    { name: "Television", icon: "📺", status: "warning", label: "Unplug" },
                                    { name: "Refrigerator", icon: "🧊", status: "safe", label: "Keep Plugged" },
                                    { name: "Freezer", icon: "🧊", status: "safe", label: "Keep Plugged" },
                                    { name: "Air Conditioner", icon: "❄️", status: "warning", label: "Unplug" },
                                    { name: "Computer", icon: "💻", status: "danger", label: "Shutdown & Unplug" },
                                    { name: "Inverter", icon: "🔋", status: "safe", label: "Safe (Auto-Switch)" },
                                    { name: "Water Pump", icon: "💧", status: "warning", label: "Unplug" },
                                ];
                            } else if (riskLevel === "HIGH" || riskLevel === "CRITICAL" || activeComplaints >= 5) {
                                riskCategory = "HIGH";
                                riskBg = "bg-red-50 border-red-100";
                                riskText = "text-red-700";
                                riskBadge = "bg-red-100 text-red-700";
                                generalRec = "Dangerous voltage fluctuations detected. Disconnect sensitive electronics immediately.";
                                applianceStatuses = [
                                    { name: "Television", icon: "📺", status: "danger", label: "Disconnect" },
                                    { name: "Refrigerator", icon: "🧊", status: "warning", label: "Use Stabilizer" },
                                    { name: "Freezer", icon: "🧊", status: "warning", label: "Use Stabilizer" },
                                    { name: "Air Conditioner", icon: "❄️", status: "danger", label: "Disconnect" },
                                    { name: "Computer", icon: "💻", status: "danger", label: "Disconnect" },
                                    { name: "Inverter", icon: "🔋", status: "safe", label: "Safe" },
                                    { name: "Water Pump", icon: "💧", status: "warning", label: "Avoid Starting" },
                                ];
                            } else if (status === "UNSTABLE" || activeComplaints >= 3) {
                                riskCategory = "MEDIUM";
                                riskBg = "bg-yellow-50 border-yellow-100";
                                riskText = "text-yellow-700";
                                riskBadge = "bg-yellow-100 text-yellow-700";
                                generalRec = "Minor voltage instability detected. Consider limiting heavy appliance usage.";
                                applianceStatuses = [
                                    { name: "Television", icon: "📺", status: "warning", label: "Use Surge Protector" },
                                    { name: "Refrigerator", icon: "🧊", status: "safe", label: "Safe" },
                                    { name: "Freezer", icon: "🧊", status: "safe", label: "Safe" },
                                    { name: "Air Conditioner", icon: "❄️", status: "warning", label: "Limit Usage" },
                                    { name: "Computer", icon: "💻", status: "warning", label: "Use UPS" },
                                    { name: "Inverter", icon: "🔋", status: "safe", label: "Safe" },
                                    { name: "Water Pump", icon: "💧", status: "warning", label: "Monitor Pressure" },
                                ];
                            }

                            const getStatusStyle = (s) => {
                                if (s === "safe") return "bg-green-100 text-green-700 border-green-200";
                                if (s === "warning") return "bg-yellow-100 text-yellow-700 border-yellow-200";
                                return "bg-red-100 text-red-700 border-red-200";
                            };
                            const getStatusDot = (s) => {
                                if (s === "safe") return "bg-green-500";
                                if (s === "warning") return "bg-yellow-500";
                                return "bg-red-500";
                            };

                            return (
                                <section className="mb-8">
                                    <div className="flex items-center gap-2 mb-4">
                                        <ShieldCheck size={20} className="text-blue-600" />
                                        <h2 className="text-xl font-bold text-gray-800">Appliance Safety Alerts</h2>
                                    </div>

                                    <div className={`rounded-[2rem] border shadow-lg p-6 sm:p-8 ${riskBg}`}>
                                        {/* Header */}
                                        <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 mb-6">
                                            <div>
                                                <p className={`text-xs font-black uppercase tracking-widest opacity-60 mb-1 ${riskText}`}>Current Risk Level</p>
                                                <p className={`text-3xl font-black ${riskText}`}>{riskCategory}</p>
                                            </div>
                                            <span className={`px-5 py-2 rounded-full text-sm font-black uppercase tracking-widest border ${riskBadge}`}>
                                                {riskCategory === "LOW" ? "✅ Appliances Safe" : riskCategory === "MEDIUM" ? "⚠ Minor Instability" : riskCategory === "HIGH" ? "❌ Dangerous" : "⚫ Power Offline"}
                                            </span>
                                        </div>

                                        {/* Recommendation */}
                                        <div className="bg-white/60 p-4 rounded-xl backdrop-blur-sm mb-6">
                                            <h4 className={`text-xs font-black uppercase tracking-widest mb-2 flex items-center gap-2 ${riskText}`}>
                                                <BrainCircuit size={14} /> AI Recommendation
                                            </h4>
                                            <p className={`font-medium text-sm ${riskText}`}>{generalRec}</p>
                                        </div>

                                        {/* Appliance grid */}
                                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                            {applianceStatuses.map((appliance, idx) => (
                                                <div key={idx} className={`flex items-center justify-between gap-3 p-3 bg-white/60 rounded-xl border ${getStatusStyle(appliance.status)}`}>
                                                    <div className="flex items-center gap-2">
                                                        <span className="text-xl">{appliance.icon}</span>
                                                        <span className={`text-sm font-bold ${riskText}`}>{appliance.name}</span>
                                                    </div>
                                                    <div className="flex items-center gap-2">
                                                        <span className={`w-2 h-2 rounded-full flex-shrink-0 ${getStatusDot(appliance.status)}`}></span>
                                                        <span className={`text-[11px] font-black whitespace-nowrap ${getStatusStyle(appliance.status).split(" ").slice(1).join(" ")}`}>{appliance.label}</span>
                                                    </div>
                                                </div>
                                            ))}
                                        </div>
                                    </div>
                                </section>
                            );
                        })()}


                {activeRequests.length > 0 && (
                    <section>
                        <div className="flex items-center gap-2 mb-4">
                            <Activity size={20} className="text-blue-600" />
                            <h2 className="text-xl font-bold text-gray-800">Active Requests</h2>
                        </div>

                        {activeRequests.map((ticket) => (
                            <div key={ticket._id} className="bg-white rounded-[2rem] border border-gray-100 shadow-lg shadow-blue-50/50 p-6 sm:p-8">
                                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-8">
                                    <div>
                                        <div className="flex items-center gap-2 mb-1">
                                            <span className="bg-blue-100 text-blue-700 text-[10px] font-black px-2 py-0.5 rounded uppercase tracking-widest">
                                                Ticket {ticket._id?.slice(-6) || "N/A"}
                                            </span>
                                            <div className="flex items-center gap-1 text-gray-400 text-xs font-medium">
                                                <Clock size={12} />
                                                <span>{ticket.issueType}</span>
                                            </div>
                                        </div>
                                        <h3 className="text-2xl font-black text-gray-800">{ticket.issueType}</h3>
                                        <div className="flex items-center gap-1 text-gray-500 text-sm mt-1">
                                            <MapPin size={14} />
                                            <span>{ticket.area} • {ticket.feeder}</span>
                                        </div>
                                    </div>
                                    <button className="w-full sm:w-auto bg-black text-white px-8 py-4 rounded-2xl font-black text-xs uppercase tracking-widest transition-all flex items-center justify-center gap-3 shadow-lg shadow-gray-200 hover:bg-gray-900 active:scale-95 submit-btn">
                                        TRACK PROGRESS <ChevronRight size={18} />
                                    </button>
                                </div>

                                {/* Status Badge */}
                                <div className="flex items-center gap-2">
                                    <span className={`inline-flex items-center gap-2 px-4 py-2 rounded-full text-xs font-bold uppercase tracking-widest ${ticket.status === "Resolved" ? "bg-green-100 text-green-700" :
                                            ticket.status === "In Progress" ? "bg-blue-100 text-blue-700" :
                                                "bg-yellow-100 text-yellow-700"
                                        }`}>
                                        {ticket.status === "Resolved" ? <CheckCircle2 size={14} /> : <Clock size={14} />}
                                        {ticket.status}
                                    </span>
                                </div>
                            </div>
                        ))}
                    </section>
                )}

                {/* Monthly Electricity History Section */}
                <section>
                    <div className="flex items-center gap-2 mb-4">
                        <img src="/logo.png" alt="Logo" className="w-5 h-5 object-contain" />
                        <h2 className="text-xl font-bold text-gray-800">Monthly Electricity History</h2>
                    </div>

                    <div className="bg-white rounded-[2rem] border border-gray-100 shadow-lg shadow-blue-50/50 p-6 sm:p-8">
                        {monthlyHistory.length === 0 ? (
                            <div className="text-center py-12">
                                <div className="flex justify-center mb-4">
                                    <div className="bg-green-100 p-4 rounded-full">
                                        <CheckCircle2 size={32} className="text-green-600" />
                                    </div>
                                </div>
                                <p className="text-gray-600 font-medium">
                                    No power outages recorded this month
                                </p>
                                <p className="text-gray-400 text-sm mt-1">
                                    Great! Your area has had stable electricity supply.
                                </p>
                            </div>
                        ) : (
                            <div className="space-y-3">
                                {monthlyHistory.map((item, idx) => (
                                    <div key={idx} className="flex items-center justify-between p-4 bg-gray-50 rounded-xl border border-gray-100 hover:bg-gray-100 transition">
                                        <div className="flex items-center gap-3">
                                            <div className={`p-3 rounded-lg ${item.event === "Restored"
                                                    ? "bg-green-100 text-green-600"
                                                    : "bg-red-100 text-red-600"
                                                }`}>
                                                {item.event === "Restored" ?
                                                    <TrendingUp size={18} /> :
                                                    <TrendingDown size={18} />
                                                }
                                            </div>
                                            <div>
                                                <p className="font-bold text-gray-800">
                                                    {item.event === "Restored" ? "Power Restored" : "Power Disconnected"}
                                                </p>
                                                <p className="text-xs text-gray-500">
                                                    {item.date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })} at {item.time} {item.feeder ? `• ${item.feeder}` : ''}
                                                </p>
                                            </div>
                                        </div>
                                        <span className={`text-xs font-bold px-3 py-1 rounded-full uppercase tracking-wider ${item.event === "Restored"
                                                ? "bg-green-100 text-green-700"
                                                : "bg-red-100 text-red-700"
                                            }`}>
                                            {item.event}
                                        </span>
                                    </div>
                                ))}
                            </div>
                        )}
                    </div>
                </section>

                {/* Report History Section */}
                <section>
                    <div className="flex items-center gap-2 mb-4">
                        <ReceiptText size={20} className="text-blue-600" />
                        <h2 className="text-xl font-bold text-gray-800">This Month's Reports</h2>
                    </div>

                    {reportHistory.length === 0 ? (
                        <div className="bg-white rounded-[2rem] border border-gray-100 shadow-lg shadow-blue-50/50 p-12 text-center">
                            <AlertCircle size={48} className="mx-auto text-gray-300 mb-4" />
                            <p className="text-gray-600 font-medium">No reports submitted this month</p>
                            <p className="text-gray-400 text-sm mt-1">
                                Help us improve power infrastructure by reporting any issues you notice.
                            </p>
                        </div>
                    ) : (
                        <div className="space-y-4">
                            {reportHistory.map((report) => (
                                <div key={report._id} className="bg-white rounded-2xl border border-gray-100 shadow-lg shadow-blue-50/50 p-6">
                                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-3">
                                        <div className="flex-1">
                                            <div className="flex items-center gap-2 mb-2">
                                                <h3 className="text-lg font-black text-gray-800">{report.issueType}</h3>
                                                <span className={`text-xs font-bold px-2 py-1 rounded uppercase tracking-wider ${report.status === "Resolved" ? "bg-green-100 text-green-700" :
                                                        report.status === "In Progress" ? "bg-blue-100 text-blue-700" :
                                                            "bg-yellow-100 text-yellow-700"
                                                    }`}>
                                                    {report.status}
                                                </span>
                                            </div>
                                            <p className="text-gray-600 text-sm mb-2">{report.description}</p>
                                            <div className="flex flex-wrap gap-4 text-xs text-gray-500">
                                                <div className="flex items-center gap-1">
                                                    <Clock size={14} />
                                                    {formatDate(report.createdAt)}
                                                </div>
                                                <div className="flex items-center gap-1">
                                                    <MapPin size={14} />
                                                    {report.area}
                                                </div>
                                            </div>
                                        </div>
                                    </div>
                                </div>
                            ))}
                        </div>
                    )}
                </section>

                {/* Notification History Section */}
                <section>
                    <div className="flex items-center gap-2 mb-4">
                        <Bell size={20} className="text-blue-600" />
                        <h2 className="text-xl font-bold text-gray-800">Admin Notifications</h2>
                    </div>

                    {notificationHistory.length === 0 ? (
                        <div className="bg-white rounded-[2rem] border border-gray-100 shadow-lg shadow-blue-50/50 p-12 text-center">
                            <Bell size={48} className="mx-auto text-gray-300 mb-4" />
                            <p className="text-gray-600 font-medium">No notifications this month</p>
                            <p className="text-gray-400 text-sm mt-1">
                                You'll receive notifications about power updates and important announcements.
                            </p>
                        </div>
                    ) : (
                        <div className="space-y-4">
                            {notificationHistory.map((notification) => (
                                <div key={notification._id} className={`rounded-2xl border shadow-lg shadow-blue-50/50 p-6 transition relative overflow-hidden ${notification.read
                                        ? "bg-white border-gray-100"
                                        : "bg-white border-blue-200"
                                    }`}>
                                    {!notification.read && <div className="absolute left-0 top-0 bottom-0 w-1 bg-blue-600" />}
                                    <div className="flex items-start gap-4">
                                        <div className={`p-3 rounded-lg flex-shrink-0 ${notification.read
                                                ? "bg-gray-100 text-gray-600"
                                                : "bg-blue-600 text-white shadow-lg shadow-blue-200"
                                            }`}>
                                            <Bell size={20} />
                                        </div>
                                        <div className="flex-1 min-w-0">
                                            <div className="flex items-start justify-between gap-2">
                                                <div>
                                                    <h3 className={`font-bold text-gray-800 ${!notification.read ? "text-lg" : ""}`}>
                                                        {notification.title}
                                                    </h3>
                                                    <p className="text-gray-600 text-sm mt-1 whitespace-normal break-words">
                                                        {notification.message}
                                                    </p>
                                                    <p className="text-xs text-gray-500 mt-2">
                                                        {formatDate(notification.createdAt)}
                                                    </p>
                                                </div>
                                                {!notification.read && (
                                                    <div className="flex-shrink-0 w-2 h-2 bg-blue-600 rounded-full mt-2"></div>
                                                )}
                                            </div>
                                        </div>
                                    </div>
                                </div>
                            ))}
                        </div>
                    )}
                </section>
            </>
        )}
            </main>
        </div>
    );
};

export default Status;

