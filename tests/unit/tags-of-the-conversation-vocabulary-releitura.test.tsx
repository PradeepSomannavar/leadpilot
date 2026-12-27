import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { useUpdateConversationTags } from "@/hooks/inbox/useConversationTags";

const patch = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api/client", () => ({ apiClient: { patch } }));
vi.mock("@/components/feedback/ApiErrorToast", () => ({ showApiError: vi.fn() }));

const CONVERSATION = "conv-1";
let qc: QueryClient;
let invalidadas: unknown[][];

function wrapper({ children }: { children: ReactNode }) {
  return <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
}

beforeEach(() => {
  patch.mockReset();
  patch.mockResolvedValue({ data: { id: CONVERSATION, tags: ["retorno"] } });
  qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  invalidadas = [];
  vi.spyOn(qc, "invalidateQueries").mockImplementation((filter) => {
    invalidadas.push((filter as { queryKey: unknown[] }).queryKey);
    return Promise.resolve();
  });
});

describe("useUpdateConversationTags", () => {
  it("have the vocabulary tags of the conversation reread after recording", async () => {
    const { result } = renderHook(() => useUpdateConversationTags(), { wrapper });

    await act(() => result.current.mutateAsync({ conversation_id: CONVERSATION, tags: ["retorno"] }));


    expect(invalidadas).toContainEqual(["conversation-tag-vocabulary"]);
  });

  it("continues to invalidate the list and the conversation", async () => {
    const { result } = renderHook(() => useUpdateConversationTags(), { wrapper });

    await act(() => result.current.mutateAsync({ conversation_id: CONVERSATION, tags: ["retorno"] }));

    expect(invalidadas).toContainEqual(["conversations"]);
    expect(invalidadas).toContainEqual(["conversation", CONVERSATION]);
  });
});
