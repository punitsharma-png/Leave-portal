import { QueryClient } from '@tanstack/react-query';
import { errorStatus } from './api';

export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        refetchOnWindowFocus: true,
        // Never retry client errors (401/403/404/422...), retry network/server errors once.
        retry: (count, error) => {
          const status = errorStatus(error);
          return count < 1 && (status === null || status >= 500);
        },
      },
    },
  });
}
