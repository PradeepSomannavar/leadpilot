import { renderHook } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { useConversationsRealtime } from "@/hooks/inbox/useConversationsRealtime";
import { useMessagesRealtime } from "@/hooks/inbox/useMessagesRealtime";

const keys: (readonly unknown[])[] = [];
vi.mock("@/hooks/realtime/useRefetchDeSeguranca", () => ({
  useRefetchDeSeguranca: ({ queryKey }: { queryKey: readonly unknown[] }) => {
    keys.push(queryKey);
    return { divergencias: 0, ultimaDivergencia: null, ultimaVerificacao: null };
  },
}));
vi.mock("@/hooks/realtime/useRealtimeChannel", () => ({
  useRealtimeChannel: () => ({ status: "SUBSCRIBED", ultimaEntrega: { current: null } }),
}));
vi.mock("@/lib/api/client", () => ({
  apiClient: { get: () => new Promise(() => {}) },
}));

const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
function wrapper({ children }: { children: ReactNode }) {
  return <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
}

describe("inbox security refetch receives stable key between renders", () => {
  it("mensagens", () => {
    keys.length = 0;
    const { rerender } = renderHook(() => useMessagesRealtime("c-1"), { wrapper });
    rerender();
    expect(keys.length).toBeGreaterThanOrEqual(2);
    expect(keys.at(-1)).toBe(keys[0]);
  });

  it("conversas", () => {
    keys.length = 0;
    const filters = { status: "open" as const };
    const { rerender } = renderHook(() => useConversationsRealtime(filters, "org-1"), { wrapper });
    rerender();
    expect(keys.length).toBeGreaterThanOrEqual(2);
    expect(keys.at(-1)).toBe(keys[0]);
  });
});
