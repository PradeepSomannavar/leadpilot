import * as React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { ApiError } from "@/lib/api/types";

const { post, get, toast, showApiError } = vi.hoisted(() => ({
  post: vi.fn(),
  get: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
  showApiError: vi.fn(),
}));

vi.mock("@/lib/api/client", () => ({
  apiClient: { post: (...a: unknown[]) => post(...a), get: (...a: unknown[]) => get(...a) },
}));
vi.mock("sonner", () => ({ toast }));
vi.mock("@/components/feedback/ApiErrorToast", () => ({ showApiError: (e: unknown) => showApiError(e) }));
vi.mock("@/hooks/auth/AuthProvider", () => ({ useAuth: () => ({ user: { id: "eu" } }) }));

import { useContinueFromAnotherNumber } from "./useContinuarPorOutroNumero";

const conflict = () => new ApiError(409, "conflict", undefined, "req-1");

function build() {
  const qc = new QueryClient();
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  );
  return renderHook(() => useContinueFromAnotherNumber(), { wrapper });
}

async function proceed() {
  const { result } = build();
  result.current.mutate({ contact_id: "c1", channel_session_id: "b" });
  await waitFor(() => expect(result.current.isSuccess).toBe(true));
  return result.current.data;
}

describe("continue on another number hook", () => {
  beforeEach(() => {
    post.mockReset();
    get.mockReset();
    showApiError.mockReset();
    Object.values(toast).forEach((f) => f.mockReset());
    post.mockResolvedValueOnce({ data: { conversation_id: "conv-b" } });
  });

  it("opens the conversation on the chosen number and claims it", async () => {
    post.mockResolvedValueOnce({});
    expect(await proceed()).toBe("conv-b");
    expect(post.mock.calls[0]).toEqual([
      "/api/v1/conversations/open-with-contact",
      { contact_id: "c1", channel_session_id: "b" },
    ]);
    expect(post.mock.calls[1]).toEqual(["/api/v1/conversations/conv-b/claim", { expected_assignee: null }]);
    expect(toast.success).toHaveBeenCalled();
  });

  it("409 when the conversation is already yours proceeds without a conflict notice", async () => {
    post.mockRejectedValueOnce(conflict());
    get.mockResolvedValueOnce({ data: { assigned_to_user_id: "eu", assigned_to_user_name: "Me" } });
    expect(await proceed()).toBe("conv-b");
    expect(toast.success).toHaveBeenCalled();
    expect(toast.info).not.toHaveBeenCalled();
  });

  it("409 with another owner opens without stealing and says who owns it", async () => {
    post.mockRejectedValueOnce(conflict());
    get.mockResolvedValueOnce({ data: { assigned_to_user_id: "outra", assigned_to_user_name: "Ana" } });
    expect(await proceed()).toBe("conv-b");
    expect(toast.info).toHaveBeenCalledWith(expect.stringContaining("Ana"));
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("claim fails for another reason: still shows the already-open conversation and error", async () => {
    const error = new ApiError(500, "internal_error", undefined, "req-2");
    post.mockRejectedValueOnce(error);
    expect(await proceed()).toBe("conv-b");
    expect(showApiError).toHaveBeenCalledWith(error);
    expect(toast.success).not.toHaveBeenCalled();
  });
});
