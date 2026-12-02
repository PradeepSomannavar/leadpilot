import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { PropsWithChildren } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { useFollowupEnrollment } from "./useFollowupEnrollment";
import { useCancelFollowupEnrollment, useFollowupQueue } from "./useFollowupQueue";

const { get, post, sucesso: success, mostrarErro: showError } = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  sucesso: vi.fn(),
  mostrarErro: vi.fn(),
}));
vi.mock("@/lib/api/client", () => ({ apiClient: { get, post } }));
vi.mock("sonner", () => ({ toast: { success: success } }));
vi.mock("@/components/feedback/ApiErrorToast", () => ({ showApiError: showError }));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));

const ID = "66666666-6666-4666-8666-666666666666";
let status: string;

function build() {
  const customer = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });
  const wrapper = ({ children }: PropsWithChildren) => (
    <QueryClientProvider client={customer}>{children}</QueryClientProvider>
  );
  return renderHook(() => ({
    dossie: useFollowupEnrollment(ID),
    fila: useFollowupQueue(),
    cancelar: useCancelFollowupEnrollment(),
  }), { wrapper });
}

beforeEach(() => {
  vi.clearAllMocks();
  status = "dormente";
  get.mockImplementation(async (url: string) => url.includes("/queue?")
    ? { data: [{ id: ID, status }] }
    : { data: { id: ID, status } });
  post.mockImplementation(async () => {
    status = "cancelled";
    return { data: { id: ID, status } };
  });
});

describe("cancellation updates both follow-up reads", () => {
  it("the open dossier and queue stop showing the long wait after confirmation", async () => {
    const { result } = build();
    await waitFor(() => expect(result.current.dossie.data?.status).toBe("dormente"));
    await waitFor(() => expect(result.current.fila.data?.pages[0]?.data[0]?.status).toBe("dormente"));

    await act(async () => { await result.current.cancelar.mutateAsync(ID); });

    await waitFor(() => expect(result.current.dossie.data?.status).toBe("cancelled"));
    await waitFor(() => expect(result.current.fila.data?.pages[0]?.data[0]?.status).toBe("cancelled"));
    expect(post).toHaveBeenCalledWith(`/api/v1/ai/followups/enrollments/${ID}/cancel`, {});
    expect(success).toHaveBeenCalledWith("Follow-up canceled.");
  });

  it("server refusal retains the read state and shows the error", async () => {
    const error = new Error("Motor ocupado");
    post.mockRejectedValueOnce(error);
    const { result } = build();
    await waitFor(() => expect(result.current.dossie.data?.status).toBe("dormente"));
    await waitFor(() => expect(result.current.fila.isSuccess).toBe(true));
    const readsBefore = get.mock.calls.length;

    await act(async () => {
      await expect(result.current.cancelar.mutateAsync(ID)).rejects.toBe(error);
    });

    expect(result.current.dossie.data?.status).toBe("dormente");
    expect(get).toHaveBeenCalledTimes(readsBefore);
    expect(showError).toHaveBeenCalledWith(error);
    expect(success).not.toHaveBeenCalled();
  });
});
