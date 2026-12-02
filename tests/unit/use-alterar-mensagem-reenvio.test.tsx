import { act, renderHook } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ApiError } from "@/lib/api/types";

const post = vi.fn();
const showApiError = vi.fn();
vi.mock("@/lib/api/client", () => ({ apiClient: { post: (...args: unknown[]) => post(...args) } }));
vi.mock("@/components/feedback/ApiErrorToast", () => ({ showApiError: (e: unknown) => showApiError(e) }));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (text: string) => text }));
const toastError = vi.fn();
vi.mock("sonner", () => ({ toast: { error: (...a: unknown[]) => toastError(...a), success: vi.fn() } }));

import { useAlterarMensagem } from "@/hooks/inbox/useAlterarMensagem";

const conversation = "44444444-4444-4444-8444-444444444444";

function setup() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const invalidar = vi.spyOn(qc, "invalidateQueries");
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
  const hook = renderHook(() => useAlterarMensagem(conversation), { wrapper });
  return { hook, invalidar };
}

async function resend(hook: ReturnType<typeof setup>["hook"]) {
  await act(async () => {
    await hook.result.current.reenviar.mutateAsync({ id: "m1", confirmado: false }).catch(() => undefined);
  });
}

afterEach(() => { post.mockReset(); showApiError.mockReset(); toastError.mockReset(); });

describe("resend via bubble: after a refusal the bubble shows the real status", () => {
  it("Server refusal reloads the thread (the bubble decided with the device's clock)", async () => {
    post.mockRejectedValueOnce(new ApiError(403, "reenvio_indisponivel", undefined, "r", "This message can't be sent again."));
    const { hook, invalidar } = setup();
    await resend(hook);
    expect(invalidar).toHaveBeenCalledWith({ queryKey: ["messages", conversation] });
    expect(showApiError).toHaveBeenCalledTimes(1);
  });

  it("'confirm before' does not become an error toast: the bubble confirmation is the one who responds", async () => {
    post.mockRejectedValueOnce(new ApiError(409, "confirmacao_necessaria", undefined, "r", "Confirm before sending again."));
    const { hook } = setup();
    await resend(hook);
    expect(showApiError).not.toHaveBeenCalled();
  });
});

describe("resending that the channel refused again", () => {
  it("the route responds 200 with the line in failed: the person is warned, with the reason", async () => {
    post.mockResolvedValueOnce({ data: { status: "failed", error_code: "channel_disabled" } });
    const { hook } = setup();
    await resend(hook);
    expect(toastError).toHaveBeenCalledTimes(1);
    const [titulo, options] = toastError.mock.calls[0] as [string, { description: string }];
    expect(titulo).toBe("The message didn't go out again.");
    expect(options.description).not.toBe("");
    expect(showApiError).not.toHaveBeenCalled();
  });

  it("code without a phrase falls into the generic phrase, never into the raw channel text", async () => {
    post.mockResolvedValueOnce({ data: { status: "failed", error_code: "codigo_novo" } });
    const { hook } = setup();
    await resend(hook);
    expect((toastError.mock.calls[0] as [string, { description: string }])[1].description).toBe("This message couldn't be sent.");
  });

  it("raw text from the channel with internal address does not reach the warning", async () => {
    post.mockResolvedValueOnce({ data: {
      status: "failed", error_code: "canal_x_error",
      error_message: "fetch failed http://servico-interno:3000/api/sendText",
    } });
    const { hook } = setup();
    await resend(hook);
    const description = (toastError.mock.calls[0] as [string, { description: string }])[1].description;
    expect(description).toBe("This message couldn't be sent.");
  });

  it("our phrase recorded in the submission (organisation suspended) reaches the notice", async () => {
    post.mockResolvedValueOnce({ data: {
      status: "failed", error_code: "org_suspensa",
      error_message: "Automatic sending blocked: the organization is suspended.",
    } });
    const { hook } = setup();
    await resend(hook);
    const description = (toastError.mock.calls[0] as [string, { description: string }])[1].description;
    expect(description).toBe("Automatic sending blocked: the organization is suspended.");
  });

  it("resend accepted (queued/sent) does not trigger warning: the bubble changes by itself", async () => {
    post.mockResolvedValueOnce({ data: { status: "queued", error_code: null } });
    const { hook } = setup();
    await resend(hook);
    expect(toastError).not.toHaveBeenCalled();
  });
});
