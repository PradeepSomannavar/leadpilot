import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { useEncaminharMensagem } from "@/hooks/inbox/useEncaminharMensagem";

const post = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api/client", () => ({ apiClient: { post } }));
vi.mock("@/components/feedback/ApiErrorToast", () => ({ showApiError: vi.fn() }));

const toastSuccess = vi.hoisted(() => vi.fn());
const toastError = vi.hoisted(() => vi.fn());
vi.mock("sonner", () => ({
  toast: { success: (m: string) => toastSuccess(m), error: (m: string) => toastError(m) },
}));

const MSG = "22222222-2222-4222-8222-222222222222";
const DESTINATION = "44444444-4444-4444-8444-444444444444";
const DESTINATION_B = "55555555-5555-4555-8555-555555555555";

const qc = new QueryClient({
  defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
});
function wrapper({ children }: { children: ReactNode }) {
  return <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
}


function keyOf(n: number): string {
  return (post.mock.calls[n]?.[2] as { idempotencyKey?: string } | undefined)?.idempotencyKey ?? "";
}

const vars = { id: MSG, conversationIdDestino: DESTINATION };

beforeEach(() => {
  post.mockReset();
  toastSuccess.mockReset();
  toastError.mockReset();
});

describe("forward: idempotence key is stable BY INTENT", () => {
  it("the second click of a double click does not become a second POST", async () => {
    let responder!: (value: unknown) => void;
    post.mockImplementation(() => new Promise((resolve) => (responder = resolve)));

    const { result } = renderHook(() => useEncaminharMensagem(), { wrapper });

    await act(async () => {
      result.current.mutate(vars);
      result.current.mutate(vars);
      await Promise.resolve();
    });


    expect(post).toHaveBeenCalledTimes(1);
    expect(keyOf(0)).toBeTruthy();

    await act(async () => {
      responder({ data: { status: "sent" } });
    });



    post.mockResolvedValue({ data: { status: "sent" } });
    await act(async () => {
      result.current.mutate(vars);
    });
    expect(post).toHaveBeenCalledTimes(2);
  });

  it("repeating the SAME intent after a failure reuses the key (idempotent retry)", async () => {
    post.mockRejectedValueOnce(new Error("rede caiu"));
    const { result } = renderHook(() => useEncaminharMensagem(), { wrapper });

    await act(async () => {
      result.current.mutate(vars);
    });
    post.mockResolvedValueOnce({ data: { status: "sent" } });
    await act(async () => {
      result.current.mutate(vars);
    });

    expect(post).toHaveBeenCalledTimes(2);
    expect(keyOf(0)).toBeTruthy();


    expect(keyOf(1)).toBe(keyOf(0));
  });

  it("changing the DESTINATION after a failure DOES NOT reuse the key (it would be a conflict on the server)", async () => {
    post.mockRejectedValueOnce(new Error("rede caiu"));
    const { result } = renderHook(() => useEncaminharMensagem(), { wrapper });

    await act(async () => {
      result.current.mutate(vars);
    });
    post.mockResolvedValueOnce({ data: { status: "sent" } });
    await act(async () => {
      result.current.mutate({ id: MSG, conversationIdDestino: DESTINATION_B });
    });

    expect(post).toHaveBeenCalledTimes(2);
    expect(keyOf(1)).not.toBe("");
    expect(keyOf(1)).not.toBe(keyOf(0));
  });

  it("closed dialogue nullifies the intention: the same pair gets a new key", async () => {
    post.mockResolvedValue({ data: { status: "sent" } });
    const { result } = renderHook(() => useEncaminharMensagem(), { wrapper });

    await act(async () => {
      result.current.mutate(vars);
    });
    await act(async () => {
      result.current.limparIntencao();
    });
    await act(async () => {
      result.current.mutate(vars);
    });

    expect(post).toHaveBeenCalledTimes(2);
    expect(keyOf(1)).not.toBe(keyOf(0));
  });
});

describe("forward: toast tells the truth about the outcome", () => {
  it("sending FAILED (201 with status failed): error toast with reason, no green toast", async () => {
    post.mockResolvedValueOnce({
      data: { status: "failed", error_code: "waha_error", error_message: null },
    });
    const { result } = renderHook(() => useEncaminharMensagem(), { wrapper });

    await act(async () => {
      result.current.mutate(vars);
    });

    expect(toastSuccess).not.toHaveBeenCalled();
    expect(toastError).toHaveBeenCalledTimes(1);
    expect(toastError.mock.calls[0]![0]).toBe(
      "Couldn't forward: We couldn't reach the WhatsApp service. Check that it's up and running.",
    );
  });

  it("our phrase from the code beats the recorded text, not to mention automation", async () => {
    post.mockResolvedValueOnce({
      data: {
        status: "failed", error_code: "channel_archived",
        error_message: "texto que o envio gravou",
      },
    });
    const { result } = renderHook(() => useEncaminharMensagem(), { wrapper });

    await act(async () => {
      result.current.mutate(vars);
    });

    expect(toastError).toHaveBeenCalledTimes(1);
    expect(toastError.mock.calls[0]![0]).toBe(
      "Couldn't forward: This number was removed from the Connections Center.",
    );
    expect(toastError.mock.calls[0]![0]).not.toContain("automation");
  });



  it.each([
    ["waha_error", "Couldn't forward: We couldn't reach the WhatsApp service. Check that it's up and running."],
    ["codigo_sem_frase", "Couldn't forward: This message couldn't be sent."],
  ])("the channel's raw text does not reach toast (%s)", async (error_code, expected) => {
    post.mockResolvedValueOnce({
      data: {
        status: "failed", error_code,
        error_message: "fetch failed http://servico-interno:3000/api/sendText",
      },
    });
    const { result } = renderHook(() => useEncaminharMensagem(), { wrapper });

    await act(async () => {
      result.current.mutate(vars);
    });

    expect(toastError).toHaveBeenCalledTimes(1);
    expect(toastError.mock.calls[0]![0]).toBe(expected);
  });

  it("send DELIVERED: success toast, no error toast", async () => {
    post.mockResolvedValueOnce({ data: { status: "sent" } });
    const { result } = renderHook(() => useEncaminharMensagem(), { wrapper });

    await act(async () => {
      result.current.mutate(vars);
    });

    expect(toastSuccess).toHaveBeenCalledWith("Message forwarded.");
    expect(toastError).not.toHaveBeenCalled();
  });
});
