import { QueryClient } from '@tanstack/react-query';

export function makeQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        gcTime: 5 * 60_000,
        refetchOnWindowFocus: false,
        /** UMA ESCADA SÓ — e ela mora no cliente HTTP. */
        retry: false,
      },
      mutations: { retry: false },
    },
  });
}
