import { act, renderHook } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

const toastError = vi.fn();
vi.mock("sonner", () => ({ toast: { error: (...a: unknown[]) => toastError(...a), success: vi.fn() } }));
vi.mock("@/components/feedback/ApiErrorToast", () => ({ showApiError: vi.fn() }));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (text: string) => text }));

import { useAlterarMensagem } from "@/hooks/inbox/useAlterarMensagem";

function answerOfRoute(status: string, errorCode: string | null): Response {
  return new Response(JSON.stringify({ data: { id: "m1", status, error_code: errorCode } }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

async function resend(): Promise<void> {
  const qc = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
  const { result } = renderHook(() => useAlterarMensagem("conv-1"), { wrapper });
  await act(async () => {
    await result.current.reenviar.mutateAsync({ id: "m1", confirmado: false }).catch(() => undefined);
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
  toastError.mockReset();
});

describe("resubmission refused again, by real apiClient", () => {
  it("body { data: { status: 'failed' } } triggers warning with reason", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => answerOfRoute("failed", "channel_disabled")));
    await resend();
    expect(toastError).toHaveBeenCalledTimes(1);
    expect(toastError.mock.calls[0]?.[0]).toBe("The message didn't go out again.");
  });

  it("body { data: { status: 'queued' } } does not warn", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => answerOfRoute("queued", null)));
    await resend();
    expect(toastError).not.toHaveBeenCalled();
  });
});
