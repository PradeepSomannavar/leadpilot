import { beforeEach, describe, expect, it, vi } from "vitest";

import { ApiError } from "@/lib/api/types";

const { post, get, toast, showApiError } = vi.hoisted(() => ({
  post: vi.fn(),
  get: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
  showApiError: vi.fn(),
}));

vi.mock("@/lib/api/client", () => ({
  apiClient: {
    post: (...args: unknown[]) => post(...args),
    get: (...args: unknown[]) => get(...args),
  },
}));
vi.mock("sonner", () => ({ toast }));
vi.mock("@/components/feedback/ApiErrorToast", () => ({
  showApiError: (...args: unknown[]) => showApiError(...args),
}));

import { takeOverConversationOnOpen } from "./take-over-conversation-on-open";

const ME = "usuario-eu";

const t = (text: string) => text;

function rejection(status: number) {
  return new ApiError(status, "recusa", undefined, "req-1");
}

describe("assumirConversaAoAbrir", () => {
  beforeEach(() => {
    post.mockReset();
    get.mockReset();
    toast.info.mockReset();
    showApiError.mockReset();
    post.mockResolvedValue({ data: {} });
  });

  it("⭐ requests a claim with null expected_assignee and returns true", async () => {
    await expect(takeOverConversationOnOpen("conv-1", { userId: ME, t })).resolves.toBe(true);

    expect(post).toHaveBeenCalledWith("/api/v1/conversations/conv-1/claim", {
      expected_assignee: null,
    });


    expect(get).not.toHaveBeenCalled();
    expect(toast.info).not.toHaveBeenCalled();
  });

  it("409 when you already own the conversation: claims silently", async () => {
    post.mockRejectedValueOnce(rejection(409));
    get.mockResolvedValueOnce({ data: { assigned_to_user_id: ME, assigned_to_user_name: "Me" } });

    await expect(takeOverConversationOnOpen("conv-1", { userId: ME, t })).resolves.toBe(true);
    expect(toast.info).not.toHaveBeenCalled();
    expect(showApiError).not.toHaveBeenCalled();
  });

  it("409 with another owner: does not claim and names the owner", async () => {
    post.mockRejectedValueOnce(rejection(409));
    get.mockResolvedValueOnce({
      data: { assigned_to_user_id: "outra", assigned_to_user_name: "Ana" },
    });

    await expect(takeOverConversationOnOpen("conv-1", { userId: ME, t })).resolves.toBe(false);
    expect(toast.info).toHaveBeenCalledWith("The conversation on this number is with Ana.");
  });

  it("claim rejected for another reason: shows the error and returns false", async () => {


    post.mockRejectedValueOnce(rejection(403));

    await expect(takeOverConversationOnOpen("conv-1", { userId: ME, t })).resolves.toBe(false);
    expect(showApiError).toHaveBeenCalledTimes(1);
    expect(get).not.toHaveBeenCalled();
    expect(toast.info).not.toHaveBeenCalled();
  });

  it("409 with failed reread: does not invent an owner and warns without a name", async () => {
    post.mockRejectedValueOnce(rejection(409));
    get.mockRejectedValueOnce(rejection(500));

    await expect(takeOverConversationOnOpen("conv-1", { userId: ME, t })).resolves.toBe(false);
    expect(toast.info).toHaveBeenCalledWith("The conversation on this number is with another agent.");
  });
});
