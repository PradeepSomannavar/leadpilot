import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useRefetchDeSeguranca } from "./useRefetchDeSeguranca";

let visibility: DocumentVisibilityState = "visible";

function setVisibility(value: DocumentVisibilityState) {
  visibility = value;
  document.dispatchEvent(new Event("visibilitychange"));
}

function build(intervalMs = 1_000) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const refetch = vi.spyOn(qc, "refetchQueries");
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  );
  const hook = renderHook(
    () =>
      useRefetchDeSeguranca({
        queryKey: ["conversas"],
        assinatura: () => "x",
        ultimaEntrega: { current: null },
        intervaloMs: intervalMs,
      }),
    { wrapper },
  );
  return { hook, refetch };
}

const advance = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

beforeEach(() => {
  vi.useFakeTimers();
  visibility = "visible";
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    get: () => visibility,
  });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("the safety refetch respects hidden tabs (issue #2235)", () => {
  it("checks on every interval while the tab is visible", async () => {
    const { refetch } = build();
    await advance(3_000);
    expect(refetch).toHaveBeenCalledTimes(3);
  });

  it("⭐ does not check a HIDDEN tab — nothing is rebuilt in hiding", async () => {
    const { refetch } = build();
    setVisibility("hidden");
    await advance(10_000);
    expect(refetch, "a aba oculta voltou a refazer a página").not.toHaveBeenCalled();
  });

  it("⭐ checks immediately on RETURN to the tab — the pause does not leave a stale screen", async () => {
    const { refetch } = build();
    setVisibility("hidden");
    await advance(5_000);
    expect(refetch).not.toHaveBeenCalled();

    await act(async () => setVisibility("visible"));
    expect(refetch, "a volta à aba não disparou a conferência imediata").toHaveBeenCalledTimes(1);

    await advance(1_000);
    expect(refetch).toHaveBeenCalledTimes(2);
  });

  it("after unmounting neither the interval nor tab return checks again", async () => {
    const { hook, refetch } = build();
    await advance(1_000);
    expect(refetch).toHaveBeenCalledTimes(1);

    hook.unmount();
    await advance(5_000);
    await act(async () => setVisibility("hidden"));
    await act(async () => setVisibility("visible"));
    expect(refetch).toHaveBeenCalledTimes(1);
  });
});
