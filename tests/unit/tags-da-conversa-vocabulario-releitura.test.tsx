import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { useUpdateConversationTags } from "@/hooks/inbox/useConversationTags";

const patch = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api/client", () => ({ apiClient: { patch } }));
vi.mock("@/components/feedback/ApiErrorToast", () => ({ showApiError: vi.fn() }));

const CONVERSA = "conv-1";
let qc: QueryClient;
let invalidadas: unknown[][];

function wrapper({ children }: { children: ReactNode }) {
  return <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
}

beforeEach(() => {
  patch.mockReset();
  patch.mockResolvedValue({ data: { id: CONVERSA, tags: ["retorno"] } });
  qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  invalidadas = [];
  vi.spyOn(qc, "invalidateQueries").mockImplementation((filtro) => {
    invalidadas.push((filtro as { queryKey: unknown[] }).queryKey);
    return Promise.resolve();
  });
});

describe("useUpdateConversationTags", () => {
  it("manda reler o vocabulário de tags da conversa depois de gravar", async () => {
    const { result } = renderHook(() => useUpdateConversationTags(), { wrapper });

    await act(() => result.current.mutateAsync({ conversation_id: CONVERSA, tags: ["retorno"] }));

    // Prefixo, sem o orgId: a chave real é ["conversation-tag-vocabulary", orgId].
    expect(invalidadas).toContainEqual(["conversation-tag-vocabulary"]);
  });

  it("segue invalidando a lista e a conversa", async () => {
    const { result } = renderHook(() => useUpdateConversationTags(), { wrapper });

    await act(() => result.current.mutateAsync({ conversation_id: CONVERSA, tags: ["retorno"] }));

    expect(invalidadas).toContainEqual(["conversations"]);
    expect(invalidadas).toContainEqual(["conversation", CONVERSA]);
  });
});
