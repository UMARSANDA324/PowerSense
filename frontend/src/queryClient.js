import { QueryClient } from "@tanstack/react-query";

/**
 * Global QueryClient instance for Nikola.
 * Configured with conservative, production-ready defaults to avoid
 * aggressive background refetching and unneeded network traffic.
 */
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      // 30 seconds default stale time
      staleTime: 30 * 1000,
      // 5 minutes garbage collection time (keeps unused data in memory)
      gcTime: 5 * 60 * 1000,
      // Retry once on failure
      retry: 1,
      // Disable automatic refetch on window focus to prevent surprise layout shifts
      refetchOnWindowFocus: false,
      // Refetch on network reconnect
      refetchOnReconnect: true,
      // Don't refetch on component remount if data is still fresh
      refetchOnMount: true,
    },
    mutations: {
      retry: 0,
    },
  },
});

export default queryClient;
