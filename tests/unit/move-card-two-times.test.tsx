import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { useMoveCard } from "@/hooks/kanban/useMoveCard";
import type { BoardData } from "@/lib/kanban/types";

const post = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api/client", () => ({ apiClient: { post } }));
vi.mock("@/components/feedback/ApiErrorToast", () => ({ showApiError: vi.fn() }));

const PIPELINE = "p-1";
const LEAD = "l-1";

function board(): BoardData {
  return {
    pipeline: { id: PIPELINE } as BoardData["pipeline"],
    stages: [],
    leads: [
      {
        id: LEAD,
        stage_id: "s-1",
        position_in_stage: 1000,
        updated_at: "2026-09-15T12:00:00.000Z",
      } as BoardData["leads"][number],
    ],
  };
}

let qc: QueryClient;
const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={qc}>{children}</QueryClientProvider>
);

beforeEach(() => {
  post.mockReset();
  qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  qc.setQueryData(["board", PIPELINE], board());
});

describe("move the same card twice in a row", () => {
  it("the second movement sends the updated_at that the server returned in the first", async () => {
    post.mockResolvedValueOnce({
      data: { id: LEAD, stage_id: "s-2", position_in_stage: 1500, updated_at: "2026-09-15T12:00:01.500Z" },
    });

    const { result } = renderHook(() => useMoveCard(PIPELINE), { wrapper });

    await act(() =>
      result.current.mutateAsync({
        leadId: LEAD,
        stageId: "s-2",
        positionInStage: 1500,
        expectedUpdatedAt: "2026-09-15T12:00:00.000Z",
      }),
    );


    const card = qc.getQueryData<BoardData>(["board", PIPELINE])!.leads.find((l) => l.id === LEAD)!;
    expect(card.updated_at).toBe("2026-09-15T12:00:01.500Z");
    expect(card.stage_id).toBe("s-2");
  });
});
