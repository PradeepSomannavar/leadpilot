import { act, cleanup, renderHook } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";

const channel = vi.hoisted(() => ({ onChange: (_payload: unknown) => {} }));
vi.mock("@/hooks/realtime/useRealtimeChannel", () => ({
  useRealtimeChannel: (opts: { onChange: (payload: unknown) => void }) => {
    channel.onChange = opts.onChange;
    return { status: "subscribed", ultimaEntrega: { current: null } };
  },
}));
import { useConversationParticipantsRealtime } from "./useParticipacoesRealtime";

afterEach(() => cleanup());

function build() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  qc.setQueryData(["conversation", "c1"], { id: "c1", body: "snapshot antigo" });
  qc.setQueryData(["messages", "c1"], { pages: [{ data: [{ id: "m1" }] }] });
  qc.setQueryData(["conversation-counts", "org"], { mine: 1 });
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
  renderHook(() => useConversationParticipantsRealtime("pessoa", "org"), { wrapper });
  return qc;
}

describe("the snapshot does not survive invitation revocation", () => {
  it("left_at clears the conversation and history before rereading authorization", async () => {
    const qc = build();
    await act(async () => channel.onChange({ new: { conversation_id: "c1", left_at: "2026-10-26T19:00:00Z" } }));
    expect(qc.getQueryData(["conversation", "c1"])).toBeUndefined();
    expect(qc.getQueryData(["messages", "c1"])).toBeUndefined();
    expect(qc.getQueryState(["conversation-counts", "org"])?.isInvalidated).toBe(true);
  });

  it("reconnection clears the snapshot even without the missed removal event", async () => {
    const qc = build();
    await act(async () => channel.onChange({ tipo: "reassinado" }));
    expect(qc.getQueryData(["conversation", "c1"])).toBeUndefined();
    expect(qc.getQueryData(["messages", "c1"])).toBeUndefined();
  });
});
