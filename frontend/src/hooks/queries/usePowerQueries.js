import { useQuery } from "@tanstack/react-query";
import api from "../../services/api";
import { queryKeys } from "../../constants/queryKeys";

/**
 * Hook to fetch single feeder power status
 */
export const usePowerStatus = ({ companyId, feeder, enabled = true } = {}) => {
  return useQuery({
    queryKey: queryKeys.powerStatus(companyId, feeder),
    queryFn: async () => {
      const url = feeder
        ? `/power/status?feeder=${encodeURIComponent(feeder)}`
        : "/power/status";
      const res = await api.get(url);
      return res.data;
    },
    staleTime: 15 * 1000, // 15 seconds
    enabled: Boolean(enabled),
  });
};

/**
 * Hook to fetch all accessible power statuses
 */
export const useAllPowerStatus = ({ companyId, role, scopeKey = "all", enabled = true } = {}) => {
  return useQuery({
    queryKey: queryKeys.allPowerStatus(companyId, role, scopeKey),
    queryFn: async () => {
      const res = await api.get("/power/all-status");
      return Array.isArray(res.data) ? res.data : [];
    },
    staleTime: 15 * 1000, // 15 seconds
    enabled: Boolean(enabled),
  });
};

export default {
  usePowerStatus,
  useAllPowerStatus,
};
