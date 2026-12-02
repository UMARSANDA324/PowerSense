import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import api from "../../services/api";
import { queryKeys } from "../../constants/queryKeys";

/**
 * Hook to fetch latest failure predictions with TanStack Query caching
 */
export const usePredictions = ({ companyId, feeder, riskLevel, enabled = true } = {}) => {
  return useQuery({
    queryKey: queryKeys.predictions(companyId, feeder, riskLevel),
    queryFn: async () => {
      const params = new URLSearchParams();
      if (feeder) params.append("feeder", feeder);
      if (riskLevel) params.append("riskLevel", riskLevel);
      const queryString = params.toString();
      const url = queryString ? `/predictions?${queryString}` : "/predictions";
      const res = await api.get(url);
      if (res.data && Array.isArray(res.data.items)) {
        return res.data.items;
      }
      if (Array.isArray(res.data)) {
        return res.data;
      }
      return [];
    },
    staleTime: 60 * 1000, // 60 seconds
    enabled: Boolean(enabled),
  });
};

/**
 * Hook to trigger prediction calculation with cache invalidation
 */
export const useRunPredictions = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async () => {
      const res = await api.post("/predictions/run");
      return res.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["predictions"] });
    },
  });
};

export default {
  usePredictions,
  useRunPredictions,
};
