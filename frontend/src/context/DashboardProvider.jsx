import { createContext, useContext, useState, useEffect, useCallback, useRef, useMemo } from "react";
import { useAuth } from "./AuthContext";
import api from "../services/api";
import socket from "../services/socket";
import { unknownPowerStatus } from "../utils/verifiedPowerStatus";
import { queryClient } from "../queryClient";

const DashboardContext = createContext(null);
const DASHBOARD_REFRESH_COOLDOWN_MS = 30000;
const DASHBOARD_REFRESH_DEBOUNCE_MS = 1500;
const DASHBOARD_REQUEST_TIMEOUT_MS = 30000;

export const DashboardProvider = ({ children }) => {
  const { user } = useAuth();
  const userFeeder = user?.assignedFeeders?.[0]?.name || user?.feeder;
  const userFeederId = user?.assignedFeeders?.[0]?._id;

  // --- STATE ---
  const [powerStatus, setPowerStatus] = useState(unknownPowerStatus);
  const [dashboardData, setDashboardData] = useState(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isDashboardLoading, setIsDashboardLoading] = useState(true);
  const [powerError, setPowerError] = useState(null);
  const abortControllerRef = useRef(null);
  const isFetchingPowerRef = useRef(false);
  const pendingPowerRefreshRef = useRef(false);
  const isFetchingDashboardRef = useRef(false);
  const dashboardAbortControllerRef = useRef(null);
  const dashboardRefreshTimerRef = useRef(null);
  const lastDashboardRefreshRef = useRef(0);
  const dashboardDataRef = useRef(null);

  useEffect(() => {
    dashboardDataRef.current = dashboardData;
  }, [dashboardData]);

  useEffect(() => {
    setDashboardData(null);
    setPowerStatus(unknownPowerStatus());
    isFetchingPowerRef.current = false;
    pendingPowerRefreshRef.current = false;
    isFetchingDashboardRef.current = false;
    lastDashboardRefreshRef.current = 0;
    if (abortControllerRef.current) abortControllerRef.current.abort();
    if (dashboardAbortControllerRef.current) dashboardAbortControllerRef.current.abort();
  }, [user?._id, user?.companyId, userFeeder, userFeederId]);

  // --- REFRESH POWER STATUS ---
  const refreshPowerStatus = useCallback(async () => {
    if (!user) { setPowerStatus(unknownPowerStatus()); setIsLoading(false); return; }
    if (isFetchingPowerRef.current) { pendingPowerRefreshRef.current = true; return; }
    isFetchingPowerRef.current = true;
    setPowerError(null);
    setIsLoading(true);

    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
    }
    const controller = new AbortController();
    abortControllerRef.current = controller;

    try {
      const url = userFeeder 
        ? `power/status?feeder=${encodeURIComponent(userFeeder)}` 
        : "power/status";
      const response = await api.get(url, { signal: controller.signal });
      if (!controller.signal.aborted) { setPowerStatus(response.data); setPowerError(null); }
    } catch (error) {
      if (error.name === "CanceledError" || error.name === "AbortError") {
        return;
      }
      console.error("Dashboard: Failed to refresh power status:", error);
      setPowerError("Unable to reach the backend. Please check your connection.");
      setPowerStatus(unknownPowerStatus());
    } finally {
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
        isFetchingPowerRef.current = false;
        setIsLoading(false);
        if (pendingPowerRefreshRef.current) { pendingPowerRefreshRef.current = false; queueMicrotask(refreshPowerStatus); }
      }
    }
  }, [user?._id, user?.companyId, userFeeder, userFeederId]);

  // --- REFRESH DASHBOARD DATA ---
  const refreshDashboardData = useCallback(async ({ force = false, background = false } = {}) => {
    if (!user || isFetchingDashboardRef.current) return;

    const now = Date.now();
    if (!force && now - lastDashboardRefreshRef.current < DASHBOARD_REFRESH_COOLDOWN_MS) {
      return;
    }

    isFetchingDashboardRef.current = true;
    lastDashboardRefreshRef.current = now;

    const shouldShowLoader = !background || !dashboardDataRef.current;
    if (shouldShowLoader) {
      setIsDashboardLoading(true);
    }

    if (dashboardAbortControllerRef.current) {
      dashboardAbortControllerRef.current.abort();
    }
    const controller = new AbortController();
    dashboardAbortControllerRef.current = controller;

    try {
      const response = await api.get("ai/analytics", {
        signal: controller.signal,
        timeout: DASHBOARD_REQUEST_TIMEOUT_MS,
      });
      if (!controller.signal.aborted && response.data && response.data.success) {
        setDashboardData(response.data.data);
      }
    } catch (error) {
      if (error.name === "CanceledError" || error.name === "AbortError") {
        return;
      }
      console.error("Dashboard: Failed to refresh analytics:", error);
    } finally {
      if (dashboardAbortControllerRef.current === controller) {
        dashboardAbortControllerRef.current = null;
        isFetchingDashboardRef.current = false;
        if (shouldShowLoader) setIsDashboardLoading(false);
      }
    }
  }, [user]);

  const scheduleDashboardRefresh = useCallback((delay = DASHBOARD_REFRESH_DEBOUNCE_MS) => {
    if (dashboardRefreshTimerRef.current) {
      clearTimeout(dashboardRefreshTimerRef.current);
    }

    dashboardRefreshTimerRef.current = setTimeout(() => {
      dashboardRefreshTimerRef.current = null;
      refreshDashboardData({ background: true });
    }, delay);
  }, [refreshDashboardData]);

  // --- INITIAL FETCH ---
  useEffect(() => {
    refreshPowerStatus();
    if (user) {
      refreshDashboardData({ force: true });
    } else {
      setDashboardData(null);
      setIsDashboardLoading(false);
    }
  }, [refreshPowerStatus, refreshDashboardData, user]);

  // Socket events invalidate; REST is the source of truth. Never manufacture a timestamp.
  useEffect(() => {
    const handleStatusUpdate = () => {
      refreshPowerStatus();
      queryClient.invalidateQueries({ queryKey: ["powerStatus"] });
      queryClient.invalidateQueries({ queryKey: ["allPowerStatus"] });
      scheduleDashboardRefresh();
    };
    socket.on("powerStatusUpdated", handleStatusUpdate);
    socket.on("powerStatusInvalidated", handleStatusUpdate);
    socket.on("connect", handleStatusUpdate);
    return () => {
      socket.off("powerStatusUpdated", handleStatusUpdate);
      socket.off("powerStatusInvalidated", handleStatusUpdate);
      socket.off("connect", handleStatusUpdate);
    };
  }, [refreshPowerStatus, scheduleDashboardRefresh]);

  // --- CLEANUP ---
  useEffect(() => {
    return () => {
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
        abortControllerRef.current = null;
      }
      if (dashboardAbortControllerRef.current) {
        dashboardAbortControllerRef.current.abort();
        dashboardAbortControllerRef.current = null;
      }
      if (dashboardRefreshTimerRef.current) {
        clearTimeout(dashboardRefreshTimerRef.current);
        dashboardRefreshTimerRef.current = null;
      }
    };
  }, []);

  const value = useMemo(() => ({
    powerStatus,
    isLoading,
    powerError,
    refreshPowerStatus,
    dashboardData,
    isDashboardLoading,
    refreshDashboardData,
  }), [powerStatus, isLoading, powerError, refreshPowerStatus, dashboardData, isDashboardLoading, refreshDashboardData]);

  return (
    <DashboardContext.Provider value={value}>
      {children}
    </DashboardContext.Provider>
  );
};

export const useDashboard = () => {
  const context = useContext(DashboardContext);
  if (!context) {
    throw new Error("useDashboard must be used within a DashboardProvider");
  }
  return context;
};
