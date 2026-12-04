import { act, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { useSendMessage } from "@/hooks/inbox/useSendMessage";

const post = vi.fn();
vi.mock("@/lib/api/client", () => ({ apiClient: { post: (...args: unknown[]) => post(...args) } }));
vi.mock("@/components/feedback/ApiErrorToast", () => ({ showApiError: vi.fn() }));

const conversation = "44444444-4444-4444-8444-444444444444";

function setup() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
  return renderHook(() => useSendMessage(), { wrapper });
}

const keyOf = (n: number) => (post.mock.calls[n]![2] as { idempotencyKey: string }).idempotencyKey;

async function send(hook: ReturnType<typeof setup>, body: string) {
  await act(async () => {
    await hook.result.current.mutateAsync({ conversation_id: conversation, body }).catch(() => undefined);
  });
}

afterEach(() => { post.mockReset(); vi.useRealTimers(); });

describe("send by composer: content-stable idempotence key", () => {
  it("the same text resent after an error takes the SAME key", async () => {
    post.mockRejectedValueOnce(new Error("rede caiu"));
    post.mockResolvedValueOnce({ data: { id: "m1", conversation_id: conversation } });
    const hook = setup();
    await send(hook, "oi");
    await send(hook, "oi");
    await waitFor(() => expect(post).toHaveBeenCalledTimes(2));
    expect(keyOf(0)).toMatch(/^[0-9a-f-]{36}$/);
    expect(keyOf(1)).toBe(keyOf(0));
  });

  it("different text is another message and gets another key", async () => {
    post.mockRejectedValue(new Error("rede caiu"));
    const hook = setup();
    await send(hook, "oi");
    await send(hook, "oi, tudo bem?");
    expect(keyOf(1)).not.toBe(keyOf(0));
  });

  it("after success the entry is cleared: the same text again is a new submission", async () => {
    post.mockResolvedValue({ data: { id: "m1", conversation_id: conversation } });
    const hook = setup();
    await send(hook, "ok");
    await send(hook, "ok");
    expect(keyOf(1)).not.toBe(keyOf(0));
  });

  it("the same text right after the error is a new message: the old receipt won't shut it up", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-10-21T12:00:00.000Z"));
    post.mockRejectedValueOnce(new Error("rede caiu"));
    post.mockResolvedValueOnce({ data: { id: "m2", conversation_id: conversation } });
    const hook = setup();
    await send(hook, "ok");
    vi.setSystemTime(new Date("2026-10-21T12:30:00.000Z"));
    await send(hook, "ok");
    expect(keyOf(1)).not.toBe(keyOf(0));
  });

  it("the same text while the first one is still in flight is another message", async () => {
    let release: (v: unknown) => void = () => undefined;
    post.mockImplementationOnce(() => new Promise((r) => { release = r; }));
    post.mockResolvedValueOnce({ data: { id: "m2", conversation_id: conversation } });
    const hook = setup();
    let first: Promise<unknown> = Promise.resolve();
    act(() => { first = hook.result.current.mutateAsync({ conversation_id: conversation, body: "ok" }); });
    await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
    await send(hook, "ok");
    expect(keyOf(1), "o segundo 'ok' reaproveitou a chave do primeiro em voo e cairia em 409").not.toBe(keyOf(0));
    await act(async () => { release({ data: { id: "m1", conversation_id: conversation } }); await first; });
  });
});
