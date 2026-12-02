import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import adminService from "../../services/adminService";
import api from "../../services/api";
import { queryKeys } from "../../constants/queryKeys";

/**
 * Hook to fetch admin dashboard statistics with TanStack Query caching
 */
export const useAdminStats = ({ companyId, role, assignedFeeders = [], enabled = true } = {}) => {
  const scopeKey = role === "admin"
    ? (assignedFeeders || []).map((f) => (f?._id || f).toString()).sort().join(",") || "none"
    : "all";

  return useQuery({
    queryKey: queryKeys.adminStats(companyId, role, scopeKey),
    queryFn: async () => {
      const data = await adminService.getStats();
      return data;
    },
    staleTime: 30 * 1000, // 30 seconds
    enabled: Boolean(enabled),
  });
};

/**
 * Hook to fetch injection substations with associated feeders
 */
export const useInjectionSubstations = ({ companyId, role, assignedFeeders = [], enabled = true } = {}) => {
  const scopeKey = role === "admin"
    ? (assignedFeeders || []).map((f) => (f?._id || f).toString()).sort().join(",") || "none"
    : "all";

  return useQuery({
    queryKey: queryKeys.injectionSubstations(companyId, role, scopeKey),
    queryFn: async () => {
      const response = await api.get("/admin/injection-substations");
      const payload = response.data;
      return Array.isArray(payload) ? payload : (payload?.data || []);
    },
    staleTime: 60 * 1000, // 60 seconds
    enabled: Boolean(enabled),
  });
};

/**
 * Hook for power status mutations with automatic cache invalidation
 */
export const useUpdatePowerStatus = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (statusData) => {
      return await adminService.updatePowerStatus(statusData);
    },
    onSuccess: () => {
      // Invalidate all admin stats, power statuses, and substations
      queryClient.invalidateQueries({ queryKey: ["adminStats"] });
      queryClient.invalidateQueries({ queryKey: ["powerStatus"] });
      queryClient.invalidateQueries({ queryKey: ["allPowerStatus"] });
      queryClient.invalidateQueries({ queryKey: ["injectionSubstations"] });
      queryClient.invalidateQueries({ queryKey: ["adminFeeders"] });
    },
  });
};

/**
 * Hook to fetch all accessible feeders for the Power Control tab.
 * Calls GET /api/admin/all-feeders which is tenant-scoped and role-aware:
 *   - super-admin / company-super-admin → all feeders for the company
 *   - admin / regional-admin            → only their assignedFeeders
 */
export const useAdminFeeders = ({ companyId, role, assignedFeeders = [], enabled = true } = {}) => {
  const scopeKey = role === "admin" || role === "regional-admin"
    ? (assignedFeeders || []).map((f) => (f?._id || f).toString()).sort().join(",") || "none"
    : "all";

  return useQuery({
    queryKey: queryKeys.adminFeeders(companyId, role, scopeKey),
    queryFn: async () => {
      const data = await adminService.getAllFeeders();
      // Normalise to guaranteed { _id, name } objects
      return Array.isArray(data)
        ? data.map((f) => ({
            _id: f._id?.toString() || f,
            name: f.name || f._id?.toString() || String(f),
            isAssigned: f.isAssigned ?? true,
            injectionSubstationId: f.injectionSubstationId || null,
          }))
        : [];
    },
    staleTime: 60 * 1000, // 60 seconds – feeders change rarely
    enabled: Boolean(enabled),
  });
};

export default {
  useAdminStats,
  useInjectionSubstations,
  useUpdatePowerStatus,
  useAdminFeeders,
};
