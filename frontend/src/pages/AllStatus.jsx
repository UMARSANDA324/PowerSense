import { useState, useMemo, useDeferredValue } from "react";
import { Search, MapPin, Power, AlertCircle, CheckCircle, Clock, ChevronRight, Activity, Zap, RefreshCw } from "lucide-react";
import { useAuth } from "../context/AuthContext.jsx";
import locationService from "../services/locationService.js";
import { useNavigate, Link } from "react-router-dom";
import socket from "../services/socket";
import api from "../services/api";
import { useQuery, useQueryClient } from "@tanstack/react-query";

const ELEVATED_ROLES = new Set(["super-admin", "company-super-admin", "regional-admin", "platform-owner"]);

const FeederCardSkeleton = () => (
    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6 animate-pulse">
        {[1, 2, 3, 4, 5, 6].map((i) => (
            <div key={i} className="bg-white rounded-2xl border border-gray-100 overflow-hidden h-[340px] flex flex-col justify-between p-6">
                <div className="space-y-4">
                    <div className="flex items-center justify-between">
                        <div className="h-6 w-24 bg-gray-200 rounded-full" />
                        <div className="h-5 w-16 bg-gray-100 rounded-full" />
                    </div>
                    <div className="h-7 w-3/4 bg-gray-200 rounded-xl" />
                    <div className="space-y-2 pt-2">
                        <div className="h-3 w-20 bg-gray-100 rounded" />
                        <div className="h-4 w-32 bg-gray-200 rounded" />
                    </div>
                    <div className="space-y-2 pt-1">
                        <div className="h-3 w-24 bg-gray-100 rounded" />
                        <div className="h-4 w-40 bg-gray-100 rounded" />
                    </div>
                </div>
                <div className="h-10 bg-gray-100 rounded-xl w-full" />
            </div>
        ))}
    </div>
);

const AllStatus = () => {
    const { user } = useAuth();
    const navigate = useNavigate();
    const queryClient = useQueryClient();
    const [searchTerm, setSearchTerm] = useState("");
    const deferredSearchTerm = useDeferredValue(searchTerm);
    const [selectedFeederId, setSelectedFeederId] = useState(null);
    const [showReportWarning, setShowReportWarning] = useState(false);

    // TanStack Query for Feeders (Tenant-Scoped, Cached, Revalidated in Background)
    const {
        data: rawFeeders = [],
        isLoading: isFeedersLoading,
        isFetching: isFeedersFetching,
        refetch: refetchFeeders
    } = useQuery({
        queryKey: ["feeders", user?._id, user?.companyId, user?.role],
        queryFn: async () => {
            return await locationService.getFeeders();
        },
        staleTime: 60 * 1000,
        gcTime: 5 * 60 * 1000,
        enabled: !!user
    });

    // TanStack Query for All Power Statuses
    const {
        data: rawStatuses = [],
        isLoading: isStatusesLoading,
        isFetching: isStatusesFetching,
        refetch: refetchStatuses
    } = useQuery({
        queryKey: ["allPowerStatus", user?._id, user?.companyId, user?.role],
        queryFn: async () => {
            const res = await api.get("/power/all-status");
            return res.data || [];
        },
        staleTime: 15 * 1000,
        gcTime: 5 * 60 * 1000,
        enabled: !!user
    });

    const loading = isFeedersLoading || isStatusesLoading;

    // Compute enriched and authorized feeders
    const enrichedFeeders = useMemo(() => {
        if (!user || !Array.isArray(rawFeeders)) return [];

        let allowedFeeders = rawFeeders;
        
        // Multi-tenant permission & role filtering:
        // Platform owners and Company Super Admins see all feeders belonging to their tenant
        if (!ELEVATED_ROLES.has(user.role)) {
            if (user.role === "admin") {
                const assignedIdSet = new Set(
                    (user.assignedFeeders || []).map((f) =>
                        f?._id ? f._id.toString() : f?.toString()
                    )
                );
                allowedFeeders = rawFeeders.filter((f) => assignedIdSet.has(f._id?.toString()));
            } else if (user.role === "user") {
                const userFeederName = (user.feeder || "").trim().toLowerCase();
                const userState = (user.state || "").trim().toLowerCase();

                allowedFeeders = rawFeeders.filter((f) => {
                    if (userFeederName && f.name?.trim().toLowerCase() === userFeederName) return true;
                    if (userState && f.wards?.some((w) => w.lga?.state?.name?.toLowerCase().includes(userState))) return true;
                    return false;
                });
            }
        }

        const statuses = Array.isArray(rawStatuses) ? rawStatuses : [];

        return allowedFeeders.map((feeder) => {
            const feederStatus = statuses.find(
                (s) => s.feeder?._id === feeder._id || s.feeder === feeder._id
            );
            let status = "Unknown";
            if (feederStatus?.lastUpdated && feederStatus?.availability !== "unavailable" && ["on", "off", "maintenance"].includes(feederStatus.status)) {
                status = feederStatus.status.charAt(0).toUpperCase() + feederStatus.status.slice(1);
            }
            return {
                ...feeder,
                status,
                lastUpdated: feederStatus?.lastUpdated
                    ? new Date(feederStatus.lastUpdated).toLocaleTimeString([], {
                        hour: "2-digit",
                        minute: "2-digit"
                    })
                    : "Not recorded"
            };
        });
    }, [user, rawFeeders, rawStatuses]);

    // Fast, responsive filtering using deferred value (INP < 50ms)
    const filteredFeeders = useMemo(() => {
        const cleanSearch = deferredSearchTerm.trim().replace(/\s+/g, " ").toLowerCase();
        if (!cleanSearch) return enrichedFeeders;

        return enrichedFeeders.filter((feeder) => {
            const wardNames = feeder.wards?.map((w) => (w.name || "").toLowerCase()) || [];
            const feederName = (feeder.name || "").toLowerCase();

            return (
                feederName.includes(cleanSearch) ||
                wardNames.some((name) => name.includes(cleanSearch))
            );
        });
    }, [deferredSearchTerm, enrichedFeeders]);

    // Handle manual refresh
    const handleRefresh = async () => {
        await Promise.allSettled([refetchFeeders(), refetchStatuses()]);
    };

    // Get status icon and colors
    const getStatusIcon = (status) => {
        switch (status) {
            case "On":
                return {
                    icon: <CheckCircle size={20} className="text-green-600" />,
                    bgColor: "bg-green-50",
                    textColor: "text-green-700",
                    badge: "bg-green-100 text-green-700"
                };
            case "Off":
                return {
                    icon: <Power size={20} className="text-black" />,
                    bgColor: "bg-white border-gray-200",
                    textColor: "text-black",
                    badge: "bg-black text-white"
                };
            case "Maintenance":
                return {
                    icon: <AlertCircle size={20} className="text-red-600" />,
                    bgColor: "bg-red-50",
                    textColor: "text-red-700",
                    badge: "bg-red-100 text-red-700"
                };
            default:
                return {
                    icon: <Clock size={20} className="text-gray-600" />,
                    bgColor: "bg-gray-50",
                    textColor: "text-gray-700",
                    badge: "bg-gray-100 text-gray-700"
                };
        }
    };

    // Check if user can report for this feeder
    const canReportForFeeder = (feeder) => {
        if (!user) return false;
        const userArea = user.ward?.toLowerCase().trim() || user.area?.toLowerCase().trim();
        // Support multiple wards per feeder
        const wardNames = feeder.wards?.map(w => w.name?.toLowerCase().trim() || "") || [];
        return wardNames.includes(userArea);
    };

    // Handle report click
    const handleReportClick = (feeder) => {
        if (!canReportForFeeder(feeder)) {
            setSelectedFeederId(feeder._id);
            setShowReportWarning(true);
            return;
        }
        // Redirect to report issue page with feeder pre-selected
        navigate("/report-issue", { state: { feeder: feeder.name } });
    };

    // Calculate system status summary
    const activeFeedersCount = useMemo(() => {
        return enrichedFeeders.filter(f => f.status === "On").length;
    }, [enrichedFeeders]);
    const recordedFeedersCount = enrichedFeeders.filter(f => f.status !== "Unknown").length;
    const systemStatusInfo = getStatusIcon(recordedFeedersCount === 0 ? "Unknown" : activeFeedersCount > 0 ? "On" : "Off");

    return (
        <div className="min-h-screen bg-gray-50 pb-20">
            {/* Page Header */}
            <div className="bg-white border-b border-gray-100">
                <div className="max-w-7xl mx-auto p-6 pt-12">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                        <div>
                            <h1 className="text-3xl font-black text-gray-800 tracking-tight">Status</h1>
                            <p className="text-gray-500 mt-2 font-medium">
                                View the latest recorded electricity status for your available feeders
                            </p>
                        </div>

                        {/* View Switcher / Diagnostics Link */}
                        <div className="flex items-center gap-2 self-start sm:self-auto">
                            <button
                                onClick={handleRefresh}
                                disabled={isFeedersFetching || isStatusesFetching}
                                className="px-3 py-2 bg-gray-100 hover:bg-gray-200 text-gray-700 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5"
                                title="Sync Grid Data"
                            >
                                <RefreshCw size={14} className={(isFeedersFetching || isStatusesFetching) ? "animate-spin text-blue-600" : ""} />
                                <span>{(isFeedersFetching || isStatusesFetching) ? "Syncing..." : "Sync"}</span>
                            </button>
                            <Link
                                to="/status/diagnostics"
                                className="px-4 py-2 bg-blue-50 hover:bg-blue-100 text-blue-700 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 border border-blue-200"
                            >
                                <Activity size={14} />
                                <span>Diagnostics & History</span>
                            </Link>
                        </div>
                    </div>

                    {/* System Status Summary */}
                    <div className="flex items-center gap-3 mt-6 bg-blue-50 p-4 rounded-xl border border-blue-200">
                        <div className="bg-blue-100 p-3 rounded-lg">
                            {systemStatusInfo.icon}
                        </div>
                        <div>
                            <p className="text-sm text-blue-600 font-semibold">System Status</p>
                            <p className={`text-lg font-bold ${systemStatusInfo.textColor}`}>
                                {activeFeedersCount} recorded ON · {enrichedFeeders.length - recordedFeedersCount} unknown
                            </p>
                        </div>
                    </div>
                </div>
            </div>

            {/* Main Content */}
            <main className="max-w-7xl mx-auto p-4 sm:p-6">
                {/* Search Bar */}
                <div className="mb-8">
                    <div className="relative">
                        <Search className="absolute left-4 top-1/2 transform -translate-y-1/2 text-gray-400" size={20} />
                        <input
                            type="text"
                            placeholder="Search by area, ward, or feeder name..."
                            value={searchTerm}
                            onChange={(e) => setSearchTerm(e.target.value)}
                            className="w-full pl-12 pr-4 py-3 border border-gray-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                        />
                    </div>
                    {searchTerm && (
                        <p className="text-sm text-gray-600 mt-2">
                            Found {filteredFeeders.length} feeder{filteredFeeders.length !== 1 ? "s" : ""}
                        </p>
                    )}
                </div>

                {/* Loading Skeleton State (Eliminates CLS) */}
                {loading ? (
                    <FeederCardSkeleton />
                ) : filteredFeeders.length === 0 ? (
                    <div className="bg-white rounded-2xl p-12 text-center border border-gray-100">
                        <AlertCircle size={48} className="mx-auto text-gray-300 mb-4" />
                        <h3 className="text-lg font-bold text-gray-800 mb-2">No Feeders Found</h3>
                        <p className="text-gray-500">
                            {searchTerm
                                ? "Try adjusting your search terms"
                                : "No feeders available in the system"}
                        </p>
                    </div>
                ) : (
                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                        {filteredFeeders.map((feeder) => {
                            const statusIcon = getStatusIcon(feeder.status);
                            const isUserArea = canReportForFeeder(feeder);

                            return (
                                <div
                                    key={feeder._id}
                                    className="bg-white rounded-2xl border border-gray-100 hover:shadow-lg transition-shadow overflow-hidden"
                                >
                                    {/* Status Header */}
                                    <div className={`${statusIcon.bgColor} p-4 border-b border-gray-100`}>
                                        <div className="flex items-center justify-between">
                                            <div className="flex items-center gap-2">
                                                {statusIcon.icon}
                                                <span className={`text-sm font-bold ${statusIcon.textColor}`}>
                                                    {feeder.status}
                                                </span>
                                            </div>
                                            <span
                                                className={`text-xs font-semibold px-3 py-1 rounded-full ${statusIcon.badge}`}
                                            >
                                                {feeder.status}
                                            </span>
                                        </div>
                                    </div>

                                    {/* Feeder Info */}
                                    <div className="p-6">
                                        {/* Feeder Name */}
                                        <h3 className="text-lg font-black text-gray-800 mb-4">
                                            {feeder.name}
                                        </h3>

                                        {/* Location Details */}
                                        <div className="space-y-4 mb-6">
                                            <div>
                                                <p className="text-xs text-gray-500 font-semibold uppercase tracking-wider mb-1">
                                                    Official Band
                                                </p>
                                                <p className="text-gray-800 font-bold">
                                                    Band {feeder.band || "N/A"}
                                                </p>
                                            </div>

                                            <div>
                                                <p className="text-xs text-gray-500 font-semibold uppercase tracking-wider mb-2">
                                                    Serving Wards
                                                </p>
                                                {(() => {
                                                    const wardsList = feeder.wards && feeder.wards.length > 0 
                                                        ? feeder.wards 
                                                        : (feeder.ward ? [feeder.ward] : []);
                                                    if (wardsList.length > 0) {
                                                        return (
                                                            <div className="space-y-1 text-sm font-semibold text-gray-700">
                                                                {wardsList.map((ward) => (
                                                                    <p key={ward._id || ward.name} className="flex items-center gap-1.5">
                                                                        <span className="text-blue-500">•</span>
                                                                        {ward.name}
                                                                    </p>
                                                                ))}
                                                            </div>
                                                        );
                                                    } else {
                                                        return (
                                                            <p className="text-sm font-medium text-gray-400 italic">
                                                                No wards assigned yet.
                                                            </p>
                                                        );
                                                    }
                                                })()}
                                            </div>
                                        </div>

                                        {/* User Area Indicator */}
                                        {user && (
                                            <div
                                                className={`mb-6 p-3 rounded-lg border ${isUserArea
                                                    ? "bg-green-50 border-green-200"
                                                    : "bg-gray-50 border-gray-200"
                                                    }`}
                                            >
                                                <p className="text-xs text-gray-600 font-semibold uppercase tracking-wider">
                                                    Your registered area
                                                </p>
                                                <p
                                                    className={`text-sm font-bold ${isUserArea ? "text-green-700" : "text-gray-700"
                                                        }`}
                                                >
                                                    {isUserArea ? (
                                                        <span className="flex items-center gap-2">
                                                            <CheckCircle size={16} />
                                                            You can report here
                                                        </span>
                                                    ) : (
                                                        `Your area: ${user.ward || user.area || "Not set"}`
                                                    )}
                                                </p>
                                            </div>
                                        )}

                                        {/* Last Updated */}
                                        <p className="text-xs text-gray-500 mb-6">
                                            Updated at {feeder.lastUpdated}
                                        </p>

                                        {/* Report Button */}
                                        {user && user.role === "user" && (
                                            <button
                                                onClick={() => handleReportClick(feeder)}
                                                className={`w-full py-3 rounded-xl font-bold flex items-center justify-center gap-2 transition ${isUserArea
                                                    ? "bg-black hover:bg-gray-900 text-white shadow-lg shadow-gray-200"
                                                    : "bg-gray-100 text-gray-400 cursor-not-allowed"
                                                    }`}
                                                disabled={!isUserArea}
                                            >
                                                <AlertCircle size={18} />
                                                {isUserArea ? "Report Issue" : "Cannot Report Here"}
                                            </button>
                                        )}
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                )}
            </main>

            {/* Report Warning Modal */}
            {showReportWarning && (
                <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4">
                    <div className="bg-white rounded-2xl shadow-xl max-w-md w-full p-6">
                        <div className="flex items-center gap-3 mb-4">
                            <div className="bg-yellow-100 p-3 rounded-full">
                                <AlertCircle size={24} className="text-yellow-600" />
                            </div>
                            <h2 className="text-xl font-bold text-gray-800">Cannot Report Here</h2>
                        </div>

                        <p className="text-gray-600 mb-6">
                            You can only report issues in your registered area. To report an issue in another area,
                            you need to update your profile first.
                        </p>

                        <div className="space-y-3">
                            <button
                                onClick={() => {
                                    setShowReportWarning(false);
                                    navigate("/profile");
                                }}
                                className="w-full bg-black hover:bg-gray-900 text-white py-3 rounded-xl font-bold transition flex items-center justify-center gap-2 shadow-lg shadow-gray-200"
                            >
                                <ChevronRight size={18} />
                                Edit Profile & Change Area
                            </button>

                            <button
                                onClick={() => setShowReportWarning(false)}
                                className="w-full bg-gray-100 hover:bg-gray-200 text-gray-800 py-3 rounded-xl font-bold transition"
                            >
                                Cancel
                            </button>
                        </div>

                        <p className="text-xs text-gray-500 text-center mt-4">
                            Your current area: {user?.ward || user?.area || "Not set"}
                        </p>
                    </div>
                </div>
            )}
        </div>
    );
};

export default AllStatus;
