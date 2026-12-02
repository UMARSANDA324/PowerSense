import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { getUnreadCount, markAsRead } from "../../services/companyMessageService";
import { queryKeys } from "../../constants/queryKeys";

/**
 * Hook to fetch unread message count
 */
export const useUnreadCount = ({ userId, companyId, enabled = true } = {}) => {
  return useQuery({
    queryKey: queryKeys.unreadCount(userId, companyId),
    queryFn: async () => {
      const res = await getUnreadCount();
      return res?.count || 0;
    },
    staleTime: 10 * 1000, // 10 seconds
    enabled: Boolean(enabled && userId),
  });
};

/**
 * Hook to mark message as read with unreadCount invalidation
 */
export const useMarkAsRead = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (messageId) => {
      return await markAsRead(messageId);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["unreadCount"] });
    },
  });
};

export default {
  useUnreadCount,
  useMarkAsRead,
};
