import * as React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const fakes = vi.hoisted(() => ({
  onChange: null as null | ((payload: unknown) => void),
  get: vi.fn(),
}));

vi.mock("@/hooks/realtime/useRealtimeChannel", () => ({
  useRealtimeChannel: (cfg: { onChange: (payload: unknown) => void }) => {
    fakes.onChange = cfg.onChange;
    return { status: "subscribed", ultimaEntrega: { current: null } };
  },
}));
vi.mock("@/hooks/realtime/useRefetchDeSeguranca", () => ({ useRefetchDeSeguranca: () => ({}) }));
vi.mock("@/lib/api/client", () => ({ apiClient: { get: (url: string) => fakes.get(url) } }));
vi.mock("@/components/feedback/ApiErrorToast", () => ({ showApiError: () => undefined }));

import { useConversationsRealtime } from "./useConversationsRealtime";
import { useConversation } from "./useConversation";

const FILTERS = {};
const list = () => fakes.get.mock.calls.filter(([u]) => String(u).startsWith("/api/v1/conversations?")).length;
const open = () => fakes.get.mock.calls.filter(([u]) => u === "/api/v1/conversations/c1").length;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

function build() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  );
  renderHook(
    () => {
      useConversationsRealtime(FILTERS, "org-1");
      useConversation("c1", true);
    },
    { wrapper },
  );
  return qc;
}

describe("realtime-requested inbox reload", () => {
  beforeEach(() => {
    fakes.get.mockReset();
    fakes.get.mockImplementation(async (url: string) =>
      url.startsWith("/api/v1/conversations?") ? { data: [] } : { data: { id: "c1" } },
    );
  });

  it("an event burst becomes ONE list fetch", async () => {
    build();
    await waitFor(() => expect(list()).toBe(1));
    for (let i = 0; i < 5; i++) fakes.onChange!({});
    await wait(400);
    expect(list()).toBe(2);
  });

  it("also reloads the open conversation that no event reached", async () => {
    build();
    await waitFor(() => expect(open()).toBe(1));
    fakes.onChange!({});
    await waitFor(() => expect(open()).toBe(2));
  });

  it("does not cancel an in-flight fetch: waits for completion and reloads afterward", async () => {
    const qc = build();
    await waitFor(() => expect(list()).toBe(1));
    let release!: () => void;
    fakes.get.mockImplementationOnce(
      () => new Promise((r) => (release = () => r({ data: [] }))),
    );
    void qc.invalidateQueries({ queryKey: ["conversations"] });
    await waitFor(() => expect(list()).toBe(2));
    fakes.onChange!({});
    await wait(400);
    expect(list(), "a busca em voo foi cancelada por uma nova").toBe(2);
    release();
    await waitFor(() => expect(list()).toBe(3));
  });
});
