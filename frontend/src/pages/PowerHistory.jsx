import React, { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  Zap, Power, Wrench, Shield, Search, RefreshCw, Calendar, Filter,
  ArrowRight, CheckCircle2, Clock, AlertTriangle, ChevronLeft,
  ChevronRight, X, Info, FileText, User, Hash, Layers
} from "lucide-react";
import api from "../services/api";
import Navbar from "../components/Navbar";
import BottomNav from "../components/BottomNav";
import { useAuth } from "../context/AuthContext";

const cleanFeederName = (name) => {
  if (!name) return "";
  return name.replace(/\s*\(auto-created\)/i, "").trim();
};

const formatEventDate = (timestamp) => {
  if (!timestamp) return "—";
  try {
    const d = new Date(timestamp);
    if (isNaN(d.getTime())) return "—";
    return d.toLocaleString("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: true,
    });
  } catch {
    return "—";
  }
};

const formatTimeAgo = (timestamp) => {
  if (!timestamp) return "";
  try {
    const now = new Date();
    const date = new Date(timestamp);
    const diffSec = Math.floor((now - date) / 1000);
    if (diffSec < 60) return "just now";
    const diffMin = Math.floor(diffSec / 60);
    if (diffMin < 60) return `${diffMin}m ago`;
    const diffHours = Math.floor(diffMin / 60);
    if (diffHours < 24) return `${diffHours}h ago`;
    const diffDays = Math.floor(diffHours / 24);
    if (diffDays < 30) return `${diffDays}d ago`;
    return date.toLocaleDateString("en-US", { month: "short", day: "numeric" });
  } catch {
    return "";
  }
};

const PowerHistory = () => {
  const { user } = useAuth();
  const [page, setPage] = useState(1);
  const [limit] = useState(12);
  const [statusFilter, setStatusFilter] = useState("");
  const [feederFilter, setFeederFilter] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [selectedEvent, setSelectedEvent] = useState(null);

  // Debounce search input
  const handleSearchChange = (e) => {
    const val = e.target.value;
    setSearchQuery(val);
    const timeout = setTimeout(() => {
      setDebouncedSearch(val);
      setPage(1);
    }, 400);
    return () => clearTimeout(timeout);
  };

  // Fetch unique feeders for dropdown filter
  const { data: feedersData } = useQuery({
    queryKey: ["powerFeedersDropdown", user?.companyId],
    queryFn: async () => {
      try {
        const res = await api.get("/power/all-status");
        if (Array.isArray(res.data)) {
          return res.data
            .map((item) => ({
              id: item.feeder?._id || item.feeder || item._id,
              name: cleanFeederName(item.feeder?.name || item.feederName || item.feeder),
            }))
            .filter((f, idx, self) => f.name && self.findIndex((s) => s.name === f.name) === idx)
            .sort((a, b) => a.name.localeCompare(b.name));
        }
        return [];
      } catch {
        return [];
      }
    },
    staleTime: 60 * 1000,
  });

  // Query paginated event-based power history
  const {
    data: historyData,
    isLoading,
    isFetching,
    isError,
    error,
    refetch,
  } = useQuery({
    queryKey: [
      "powerHistoryEvents",
      { page, limit, status: statusFilter, feeder: feederFilter, search: debouncedSearch, startDate, endDate },
    ],
    queryFn: async () => {
      const params = {
        page,
        limit,
      };
      if (statusFilter) params.status = statusFilter;
      if (feederFilter) params.feeder = feederFilter;
      if (debouncedSearch) params.search = debouncedSearch;
      if (startDate) params.startDate = startDate;
      if (endDate) params.endDate = endDate;

      const res = await api.get("/power/history", { params });
      return res.data;
    },
    keepPreviousData: true,
  });

  const events = historyData?.events || [];
  const pagination = historyData?.pagination || { page: 1, pages: 1, total: 0, limit: 12 };
  const summary = historyData?.summary || {
    powerOnCount: 0,
    powerOffCount: 0,
    maintenanceCount: 0,
    totalEvents: 0,
  };

  const hasActiveFilters = Boolean(statusFilter || feederFilter || debouncedSearch || startDate || endDate);

  const resetFilters = () => {
    setStatusFilter("");
    setFeederFilter("");
    setSearchQuery("");
    setDebouncedSearch("");
    setStartDate("");
    setEndDate("");
    setPage(1);
  };

  return (
    <div className="min-h-screen bg-slate-50/60 pb-12 text-gray-900 font-sans">
      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-4 sm:py-6 space-y-8">
        {/* ── Top Header Banner ── */}
        <div className="bg-gradient-to-r from-blue-700 via-blue-600 to-indigo-700 rounded-3xl p-6 sm:p-8 text-white shadow-xl shadow-blue-500/10 flex flex-col md:flex-row md:items-center md:justify-between gap-6">
          <div className="flex items-center gap-4">
            <div className="w-14 h-14 rounded-2xl bg-white/10 backdrop-blur-md border border-white/20 flex items-center justify-center shrink-0 shadow-inner">
              <Clock className="w-7 h-7 text-white" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-2xl sm:text-3xl font-black tracking-tight text-white">Power History</h1>
                <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-white/20 text-blue-50 border border-white/20">
                  Event Audit
                </span>
              </div>
              <p className="text-blue-100 text-xs sm:text-sm font-medium mt-1 max-w-xl">
                Chronological audit timeline of operational grid changes, feeder status transitions, and maintenance logs.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3 self-end md:self-auto">
            <button
              type="button"
              onClick={() => refetch()}
              disabled={isFetching}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-2xl bg-white/10 hover:bg-white/20 border border-white/20 text-white text-xs font-bold transition-all disabled:opacity-50"
            >
              <RefreshCw size={14} className={isFetching ? "animate-spin" : ""} />
              {isFetching ? "Refreshing..." : "Refresh Feed"}
            </button>
          </div>
        </div>

        {/* ── 4 Summary Cards ── */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {/* Total Events */}
          <div className="bg-white rounded-3xl border border-gray-100 p-5 shadow-sm space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-black uppercase tracking-wider text-gray-500">Total Events</span>
              <div className="w-8 h-8 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center">
                <FileText size={16} />
              </div>
            </div>
            <div className="text-2xl sm:text-3xl font-black text-gray-900">{summary.totalEvents}</div>
            <p className="text-[11px] text-gray-400 font-medium">Logged status changes</p>
          </div>

          {/* Power On */}
          <div className="bg-white rounded-3xl border border-gray-100 p-5 shadow-sm space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-black uppercase tracking-wider text-emerald-600">Power On Events</span>
              <div className="w-8 h-8 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center">
                <Zap size={16} className="fill-emerald-600" />
              </div>
            </div>
            <div className="text-2xl sm:text-3xl font-black text-emerald-600">{summary.powerOnCount}</div>
            <p className="text-[11px] text-gray-400 font-medium">Restored connections</p>
          </div>

          {/* Power Off */}
          <div className="bg-white rounded-3xl border border-gray-100 p-5 shadow-sm space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-black uppercase tracking-wider text-rose-600">Power Off Events</span>
              <div className="w-8 h-8 rounded-xl bg-rose-50 text-rose-600 flex items-center justify-center">
                <Power size={16} />
              </div>
            </div>
            <div className="text-2xl sm:text-3xl font-black text-rose-600">{summary.powerOffCount}</div>
            <p className="text-[11px] text-gray-400 font-medium">Outages & shutdowns</p>
          </div>

          {/* Maintenance */}
          <div className="bg-white rounded-3xl border border-gray-100 p-5 shadow-sm space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-black uppercase tracking-wider text-slate-700">Maintenance Events</span>
              <div className="w-8 h-8 rounded-xl bg-slate-100 text-slate-700 flex items-center justify-center">
                <Wrench size={16} />
              </div>
            </div>
            <div className="text-2xl sm:text-3xl font-black text-slate-800">{summary.maintenanceCount}</div>
            <p className="text-[11px] text-gray-400 font-medium">Scheduled service work</p>
          </div>
        </div>

        {/* ── Filter Bar ── */}
        <div className="bg-white rounded-3xl border border-gray-100 p-6 shadow-sm space-y-4">
          {/* Top row: Status pills & search */}
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            {/* Status Tabs */}
            <div className="flex flex-wrap items-center gap-2">
              {[
                { label: "All Events", value: "" },
                { label: "Power On", value: "on", color: "text-emerald-700 bg-emerald-50" },
                { label: "Power Off", value: "off", color: "text-rose-700 bg-rose-50" },
                { label: "Maintenance", value: "maintenance", color: "text-slate-800 bg-slate-100" },
              ].map((tab) => {
                const isActive = statusFilter === tab.value;
                return (
                  <button
                    key={tab.value}
                    type="button"
                    onClick={() => {
                      setStatusFilter(tab.value);
                      setPage(1);
                    }}
                    className={`px-4 py-2 rounded-xl text-xs font-bold transition-all ${
                      isActive
                        ? "bg-gray-900 text-white shadow-md shadow-gray-900/10"
                        : "bg-gray-50 text-gray-600 hover:bg-gray-100 hover:text-gray-900"
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>

            {/* Search Input */}
            <div className="relative w-full lg:w-72">
              <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-400" size={16} />
              <input
                type="text"
                placeholder="Search feeder or user..."
                value={searchQuery}
                onChange={handleSearchChange}
                className="w-full py-2.5 pl-10 pr-8 bg-gray-50 border border-gray-200 rounded-xl text-xs font-semibold text-gray-800 outline-none focus:ring-2 focus:ring-blue-500 focus:bg-white transition-all"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery("");
                    setDebouncedSearch("");
                    setPage(1);
                  }}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-700"
                >
                  <X size={14} />
                </button>
              )}
            </div>
          </div>

          {/* Bottom row: Feeder dropdown & Date ranges */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pt-3 border-t border-gray-100">
            <div className="flex flex-wrap items-center gap-3">
              {/* Feeder Dropdown */}
              <div className="flex items-center gap-2">
                <span className="text-xs font-bold text-gray-500">Feeder:</span>
                <select
                  value={feederFilter}
                  onChange={(e) => {
                    setFeederFilter(e.target.value);
                    setPage(1);
                  }}
                  className="py-2 px-3 bg-gray-50 border border-gray-200 rounded-xl text-xs font-bold text-gray-800 outline-none focus:ring-2 focus:ring-blue-500"
                >
                  <option value="">All Feeders</option>
                  {(feedersData || []).map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name}
                    </option>
                  ))}
                </select>
              </div>

              {/* Date Pickers */}
              <div className="flex items-center gap-2">
                <span className="text-xs font-bold text-gray-500">From:</span>
                <input
                  type="date"
                  value={startDate}
                  onChange={(e) => {
                    setStartDate(e.target.value);
                    setPage(1);
                  }}
                  className="py-1.5 px-3 bg-gray-50 border border-gray-200 rounded-xl text-xs font-bold text-gray-800 outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>

              <div className="flex items-center gap-2">
                <span className="text-xs font-bold text-gray-500">To:</span>
                <input
                  type="date"
                  value={endDate}
                  onChange={(e) => {
                    setEndDate(e.target.value);
                    setPage(1);
                  }}
                  className="py-1.5 px-3 bg-gray-50 border border-gray-200 rounded-xl text-xs font-bold text-gray-800 outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
            </div>

            {hasActiveFilters && (
              <button
                type="button"
                onClick={resetFilters}
                className="text-xs font-bold text-blue-600 hover:text-blue-800 underline self-start sm:self-auto"
              >
                Clear All Filters
              </button>
            )}
          </div>
        </div>

        {/* ── Chronological Event List ── */}
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-black text-gray-900 tracking-tight">Timeline of Power Changes</h2>
            <span className="text-xs font-bold text-gray-500">
              Showing {events.length > 0 ? (pagination.page - 1) * pagination.limit + 1 : 0} -{" "}
              {Math.min(pagination.page * pagination.limit, pagination.total)} of {pagination.total} events
            </span>
          </div>

          {/* Loading Skeleton */}
          {isLoading && (
            <div className="space-y-3">
              {[...Array(5)].map((_, i) => (
                <div key={i} className="bg-white rounded-2xl border border-gray-100 p-5 animate-pulse flex items-center justify-between gap-4">
                  <div className="flex items-center gap-4">
                    <div className="w-12 h-12 rounded-2xl bg-gray-100 shrink-0" />
                    <div className="space-y-2">
                      <div className="w-48 h-4 bg-gray-200 rounded" />
                      <div className="w-32 h-3 bg-gray-100 rounded" />
                    </div>
                  </div>
                  <div className="w-24 h-8 bg-gray-100 rounded-xl" />
                </div>
              ))}
            </div>
          )}

          {/* Error State */}
          {isError && !isLoading && (
            <div className="bg-red-50 border border-red-100 rounded-3xl p-8 text-center space-y-3">
              <AlertTriangle className="w-10 h-10 text-red-500 mx-auto" />
              <h3 className="text-base font-black text-red-900">Failed to Load Power History</h3>
              <p className="text-xs font-medium text-red-700 max-w-md mx-auto">
                {error?.response?.data?.message || error?.message || "An unexpected error occurred while fetching power history."}
              </p>
              <button
                type="button"
                onClick={() => refetch()}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-bold transition-all shadow-md shadow-red-200"
              >
                <RefreshCw size={14} /> Retry
              </button>
            </div>
          )}

          {/* Empty State */}
          {!isLoading && !isError && events.length === 0 && (
            <div className="bg-white rounded-3xl border border-gray-100 p-12 text-center space-y-4">
              <div className="w-16 h-16 rounded-full bg-blue-50 text-blue-500 flex items-center justify-center mx-auto">
                <Clock size={28} />
              </div>
              <div>
                <h3 className="text-base font-black text-gray-900">No Power History Events Found</h3>
                <p className="text-xs text-gray-500 font-medium mt-1 max-w-sm mx-auto">
                  {hasActiveFilters
                    ? "No events match the selected filters. Try broadening your filter criteria."
                    : "No power status events have been logged yet for your company."}
                </p>
              </div>
              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={resetFilters}
                  className="px-5 py-2.5 rounded-xl bg-gray-900 hover:bg-black text-white text-xs font-bold transition-all"
                >
                  Clear Filters
                </button>
              )}
            </div>
          )}

          {/* Event Cards */}
          {!isLoading && !isError && events.length > 0 && (
            <div className="space-y-3">
              {events.map((event) => {
                const status = (event.status || "").toLowerCase();
                const prevStatus = (event.previousStatus || "unknown").toLowerCase();
                const feederName = cleanFeederName(event.feederName || event.feeder?.name || "Feeder");
                const actorName = event.updatedBy?.fullName || "System Admin";
                const actorRole = event.updatedBy?.role || "System";

                const isPowerOn = status === "on";
                const isPowerOff = status === "off";
                const isMaintenance = status === "maintenance";

                const badgeBg = isPowerOn
                  ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                  : isPowerOff
                  ? "bg-rose-50 text-rose-700 border-rose-200"
                  : "bg-slate-100 text-slate-800 border-slate-200";

                return (
                  <div
                    key={event._id}
                    onClick={() => setSelectedEvent(event)}
                    className="bg-white rounded-3xl border border-gray-100 p-5 sm:p-6 shadow-sm hover:shadow-md hover:border-blue-100 transition-all cursor-pointer flex flex-col md:flex-row md:items-center justify-between gap-4"
                  >
                    {/* Left: Icon & Core Details */}
                    <div className="flex items-start sm:items-center gap-4">
                      {/* Event Status Icon */}
                      <div
                        className={`w-12 h-12 rounded-2xl flex items-center justify-center shrink-0 border ${
                          isPowerOn
                            ? "bg-emerald-500 text-white border-emerald-400 shadow-md shadow-emerald-500/20"
                            : isPowerOff
                            ? "bg-rose-500 text-white border-rose-400 shadow-md shadow-rose-500/20"
                            : "bg-slate-800 text-white border-slate-700 shadow-md shadow-slate-800/20"
                        }`}
                      >
                        {isPowerOn && <Zap size={22} className="fill-white" />}
                        {isPowerOff && <Power size={22} />}
                        {isMaintenance && <Wrench size={20} />}
                      </div>

                      {/* Feeder & Transition */}
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="text-sm sm:text-base font-black text-gray-900">{feederName}</h3>
                          <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider border ${badgeBg}`}>
                            {isPowerOn ? "POWER ON" : isPowerOff ? "POWER OFF" : "MAINTENANCE"}
                          </span>
                        </div>

                        {/* Transition Indicator */}
                        <div className="flex items-center gap-2 text-xs font-bold text-gray-500">
                          <span
                            className={`px-2 py-0.5 rounded-md text-[10px] font-black uppercase ${
                              prevStatus === "on"
                                ? "bg-emerald-100 text-emerald-800"
                                : prevStatus === "off"
                                ? "bg-rose-100 text-rose-800"
                                : prevStatus === "maintenance"
                                ? "bg-amber-100 text-amber-800"
                                : "bg-gray-100 text-gray-600"
                            }`}
                          >
                            {prevStatus.toUpperCase()}
                          </span>
                          <ArrowRight size={13} className="text-gray-400 shrink-0" />
                          <span
                            className={`px-2 py-0.5 rounded-md text-[10px] font-black uppercase ${
                              status === "on"
                                ? "bg-emerald-100 text-emerald-800"
                                : status === "off"
                                ? "bg-rose-100 text-rose-800"
                                : "bg-slate-200 text-slate-800"
                            }`}
                          >
                            {status.toUpperCase()}
                          </span>
                        </div>
                      </div>
                    </div>

                    {/* Right: Actor, Reason snippet & Timestamps */}
                    <div className="flex flex-col md:items-end gap-1.5 pt-3 md:pt-0 border-t md:border-t-0 border-gray-100 text-left md:text-right">
                      {/* Timestamp */}
                      <div className="flex items-center gap-2 text-xs font-bold text-gray-900">
                        <Clock size={13} className="text-gray-400" />
                        <span>{formatEventDate(event.timestamp)}</span>
                        <span className="text-[10px] text-gray-400 font-medium">({formatTimeAgo(event.timestamp)})</span>
                      </div>

                      {/* Actor */}
                      <div className="flex items-center gap-1.5 text-xs text-gray-500 font-medium">
                        <User size={13} className="text-gray-400" />
                        <span>
                          By <strong className="text-gray-700">{actorName}</strong> ({actorRole})
                        </span>
                      </div>

                      {/* Reason snippet */}
                      {event.reason && (
                        <p className="text-[11px] font-medium text-gray-600 italic max-w-sm truncate">
                          "{event.reason}"
                        </p>
                      )}

                      <span className="text-[10px] text-blue-600 font-bold hover:underline mt-0.5">
                        Inspect Event Details ➔
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* ── Server-Side Pagination Controls ── */}
          {pagination.pages > 1 && (
            <div className="bg-white rounded-3xl border border-gray-100 p-4 shadow-sm flex items-center justify-between">
              <button
                type="button"
                disabled={pagination.page <= 1 || isFetching}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl border border-gray-200 text-xs font-bold text-gray-700 hover:bg-gray-50 disabled:opacity-40 disabled:cursor-not-allowed transition-all"
              >
                <ChevronLeft size={16} /> Previous
              </button>

              <div className="text-xs font-bold text-gray-600">
                Page <span className="text-gray-900 font-black">{pagination.page}</span> of{" "}
                <span className="text-gray-900 font-black">{pagination.pages}</span>
              </div>

              <button
                type="button"
                disabled={pagination.page >= pagination.pages || isFetching}
                onClick={() => setPage((p) => Math.min(pagination.pages, p + 1))}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl border border-gray-200 text-xs font-bold text-gray-700 hover:bg-gray-50 disabled:opacity-40 disabled:cursor-not-allowed transition-all"
              >
                Next <ChevronRight size={16} />
              </button>
            </div>
          )}
        </div>
      </main>

      {/* ── Detailed Event Inspection Modal ── */}
      {selectedEvent && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm animate-in fade-in duration-200">
          <div className="bg-white rounded-[2.5rem] border border-gray-100 p-6 sm:p-8 max-w-lg w-full space-y-6 shadow-2xl animate-in zoom-in-95 duration-200 max-h-[90vh] overflow-y-auto">
            {/* Header */}
            <div className="flex items-start justify-between gap-4">
              <div className="flex items-center gap-3">
                <div
                  className={`w-12 h-12 rounded-2xl flex items-center justify-center shrink-0 ${
                    selectedEvent.status === "on"
                      ? "bg-emerald-500 text-white"
                      : selectedEvent.status === "off"
                      ? "bg-rose-500 text-white"
                      : "bg-slate-800 text-white"
                  }`}
                >
                  {selectedEvent.status === "on" && <Zap size={22} className="fill-white" />}
                  {selectedEvent.status === "off" && <Power size={22} />}
                  {selectedEvent.status === "maintenance" && <Wrench size={20} />}
                </div>
                <div>
                  <h3 className="text-lg font-black text-gray-900 leading-tight">
                    {cleanFeederName(selectedEvent.feederName || selectedEvent.feeder?.name)}
                  </h3>
                  <p className="text-xs font-bold text-gray-400">Power Event Audit Log</p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setSelectedEvent(null)}
                className="w-8 h-8 rounded-full bg-gray-100 hover:bg-gray-200 text-gray-500 flex items-center justify-center transition-all"
              >
                <X size={16} />
              </button>
            </div>

            {/* Event Specs Grid */}
            <div className="grid grid-cols-2 gap-3 p-4 bg-gray-50 rounded-2xl border border-gray-100 text-xs">
              <div>
                <span className="font-bold text-gray-400 uppercase text-[10px] tracking-wider block">Action Applied</span>
                <span className="font-black text-gray-900 uppercase">{selectedEvent.status}</span>
              </div>
              <div>
                <span className="font-bold text-gray-400 uppercase text-[10px] tracking-wider block">Prior State</span>
                <span className="font-black text-gray-900 uppercase">{selectedEvent.previousStatus || "Unknown"}</span>
              </div>
              <div className="col-span-2 pt-2 border-t border-gray-200/60">
                <span className="font-bold text-gray-400 uppercase text-[10px] tracking-wider block">Logged At</span>
                <span className="font-bold text-gray-800">{formatEventDate(selectedEvent.timestamp)}</span>
              </div>
            </div>

            {/* Actor Information */}
            <div className="space-y-2">
              <h4 className="text-xs font-black uppercase tracking-wider text-gray-400 flex items-center gap-1.5">
                <User size={13} /> Initiating Actor
              </h4>
              <div className="p-4 bg-blue-50/60 rounded-2xl border border-blue-100 space-y-1">
                <p className="text-sm font-black text-blue-950">
                  {selectedEvent.updatedBy?.fullName || "System Administrator"}
                </p>
                <p className="text-xs text-blue-800 font-medium">
                  Role: <strong className="capitalize">{selectedEvent.updatedBy?.role || "System"}</strong>
                </p>
                {selectedEvent.updatedBy?.email && (
                  <p className="text-xs text-blue-600 font-medium">{selectedEvent.updatedBy.email}</p>
                )}
              </div>
            </div>

            {/* Restoration / Maintenance Window */}
            {(selectedEvent.expectedRestoreTime || selectedEvent.expectedOutageTime || selectedEvent.maintenanceStart) && (
              <div className="space-y-2">
                <h4 className="text-xs font-black uppercase tracking-wider text-gray-400 flex items-center gap-1.5">
                  <Clock size={13} /> Scheduled Windows
                </h4>
                <div className="p-4 bg-amber-50/70 border border-amber-100 rounded-2xl text-xs space-y-1">
                  {selectedEvent.expectedRestoreTime && (
                    <p className="text-amber-900 font-semibold">
                      <strong>Expected Restoration:</strong> {formatEventDate(selectedEvent.expectedRestoreTime)}
                    </p>
                  )}
                  {selectedEvent.expectedOutageTime && (
                    <p className="text-amber-900 font-semibold">
                      <strong>Expected Outage:</strong> {formatEventDate(selectedEvent.expectedOutageTime)}
                    </p>
                  )}
                </div>
              </div>
            )}

            {/* Reason / Notes */}
            {selectedEvent.reason && (
              <div className="space-y-2">
                <h4 className="text-xs font-black uppercase tracking-wider text-gray-400 flex items-center gap-1.5">
                  <FileText size={13} /> Operational Notes / Reason
                </h4>
                <div className="p-4 bg-gray-50 border border-gray-100 rounded-2xl text-xs font-medium text-gray-800 leading-relaxed">
                  {selectedEvent.reason}
                </div>
              </div>
            )}

            {/* Audit References */}
            <div className="pt-2 border-t border-gray-100 flex items-center justify-between text-[11px] text-gray-400 font-medium">
              <span>Event ID: #{String(selectedEvent._id).slice(-8)}</span>
              <span>Tenant: #{String(selectedEvent.companyId || user?.companyId).slice(-6)}</span>
            </div>

            <button
              type="button"
              onClick={() => setSelectedEvent(null)}
              className="w-full py-3.5 rounded-2xl font-black text-xs bg-gray-900 hover:bg-black text-white transition-all shadow-md shadow-gray-200"
            >
              Close Audit View
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

export default PowerHistory;
