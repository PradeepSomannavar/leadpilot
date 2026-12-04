import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { BoardData } from "@/lib/kanban/types";

const post = vi.hoisted(() => vi.fn());
const patch = vi.hoisted(() => vi.fn());
const capturado = vi.hoisted(() => ({
  onDragEnd: null as ((r: unknown) => void) | null,
}));

vi.mock("@hello-pangea/dnd", () => ({
  DragDropContext: ({
    onDragEnd,
    children,
  }: {
    onDragEnd: (r: unknown) => void;
    children: ReactNode;
  }) => {
    capturado.onDragEnd = onDragEnd;
    return <div>{children}</div>;
  },
}));
vi.mock("@/components/kanban/StageColumn", () => ({ StageColumn: () => null }));
vi.mock("@/components/kanban/LeadDossier", () => ({ LeadDossier: () => null }));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (text: string) => text }));
vi.mock("@/hooks/inbox/useAssignableMembers", () => ({
  useAssignableMembers: () => ({ data: [] }),
}));
vi.mock("@/hooks/leads/useAtRiskLeads", () => ({ useAtRiskLeads: () => ({ data: null }) }));
vi.mock("@/hooks/leads/useReactivations", () => ({ useReactivations: () => ({ data: [] }) }));
vi.mock("@/hooks/realtime/useRealtimeChannel", () => ({
  useRealtimeChannel: () => ({ status: "SUBSCRIBED", ultimaEntrega: null }),
}));
vi.mock("@/hooks/realtime/useRefetchDeSeguranca", () => ({
  useRefetchDeSeguranca: () => undefined,
}));
vi.mock("@/lib/api/client", () => ({
  apiClient: { post, patch, get: vi.fn(() => new Promise<never>(() => {})) },
}));
vi.mock("@/components/feedback/ApiErrorToast", () => ({ showApiError: vi.fn() }));

import { KanbanBoard } from "@/components/kanban/KanbanBoard";
import { useEditLead, useLoseLead, useWinLead } from "@/hooks/kanban/useUpdateLead";

const PIPELINE = "p-1";
const LEAD = "l-1";
const BEFORE = "2026-09-15T12:00:00.000Z";
const AFTER_OF_FIRST = "2026-09-15T12:00:01.500Z";

function board(): BoardData {
  return {
    pipeline: { id: PIPELINE, settings: null } as unknown as BoardData["pipeline"],
    stages: [
      { id: "s-1", name: "New", position: 0 },
      { id: "s-2", name: "Contact", position: 1 },
    ] as unknown as BoardData["stages"],
    leads: [
      {
        id: LEAD,
        stage_id: "s-1",
        position_in_stage: 1000,
        updated_at: BEFORE,
      } as BoardData["leads"][number],
    ],
  };
}


const releaseInS2 = {
  draggableId: LEAD,
  source: { droppableId: "s-1", index: 0 },
  destination: { droppableId: "s-2", index: 0 },
  reason: "DROP",
  type: "DEFAULT",
  mode: "FLUID",
};

let qc: QueryClient;
const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={qc}>{children}</QueryClientProvider>
);

async function drag(): Promise<void> {
  await act(async () => {
    capturado.onDragEnd?.(releaseInS2);
  });
}

beforeEach(() => {
  post.mockReset();
  patch.mockReset();
  capturado.onDragEnd = null;
  qc = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  qc.setQueryData(["board", PIPELINE], board());
});

describe("the frame sends the updated_at of the card it renders", () => {
  it("the first drag sends the updated_at that came from the server to the board", async () => {
    post.mockResolvedValue({
      data: { id: LEAD, stage_id: "s-2", position_in_stage: 500, updated_at: AFTER_OF_FIRST },
    });
    render(<KanbanBoard pipelineId={PIPELINE} />, { wrapper });
    await waitFor(() => expect(capturado.onDragEnd).not.toBeNull());

    await drag();

    expect(post).toHaveBeenCalledWith(
      `/api/v1/leads/${LEAD}/move`,
      expect.objectContaining({ stage_id: "s-2", expected_updated_at: BEFORE }),
    );
  });

  it("the second drag of the SAME card sends the updated_at that the first returned", async () => {
    post
      .mockResolvedValueOnce({
        data: { id: LEAD, stage_id: "s-2", position_in_stage: 500, updated_at: AFTER_OF_FIRST },
      })
      .mockResolvedValueOnce({
        data: {
          id: LEAD,
          stage_id: "s-2",
          position_in_stage: 250,
          updated_at: "2026-09-15T12:00:03.000Z",
        },
      });
    render(<KanbanBoard pipelineId={PIPELINE} />, { wrapper });
    await waitFor(() => expect(capturado.onDragEnd).not.toBeNull());

    await drag();
    await waitFor(() => expect(post).toHaveBeenCalledTimes(1));

    await drag();
    await waitFor(() => expect(post).toHaveBeenCalledTimes(2));

    expect(post).toHaveBeenLastCalledWith(
      `/api/v1/leads/${LEAD}/move`,
      expect.objectContaining({ expected_updated_at: AFTER_OF_FIRST }),
    );
  });
});

const AFTER_OF_EDIT = "2026-09-15T12:00:02.000Z";

async function boardMounted(): Promise<void> {
  render(<KanbanBoard pipelineId={PIPELINE} />, { wrapper });
  await waitFor(() => expect(capturado.onDragEnd).not.toBeNull());
}

async function boardRedesenhado(expected: string): Promise<void> {
  await waitFor(() =>
    expect(
      qc.getQueryData<BoardData>(["board", PIPELINE])!.leads.find((l) => l.id === LEAD)!.updated_at,
    ).toBe(expected),
  );
  await act(async () => {});
}

describe("move the business and then drag", () => {
  it("after EDIT, the drag sends the updated_at that the edit returned", async () => {
    patch.mockResolvedValue({
      data: { id: LEAD, stage_id: "s-1", updated_at: AFTER_OF_EDIT },
    });
    post.mockResolvedValue({
      data: { id: LEAD, stage_id: "s-2", position_in_stage: 500, updated_at: "2026-09-15T12:00:09.000Z" },
    });
    await boardMounted();

    const { result } = renderHook(() => useEditLead(PIPELINE), { wrapper });
    await act(() => result.current.mutateAsync({ leadId: LEAD, patch: { title: "novo" } }));
    await boardRedesenhado(AFTER_OF_EDIT);

    await drag();

    expect(post).toHaveBeenCalledWith(
      `/api/v1/leads/${LEAD}/move`,
      expect.objectContaining({ expected_updated_at: AFTER_OF_EDIT }),
    );
  });

  it("after LOSING, drag sends the updated_at that the loss returned", async () => {
    post.mockImplementation(async (url: string) =>
      url.endsWith("/lose")
        ? { data: { id: LEAD, stage_id: "s-1", status: "lost", updated_at: AFTER_OF_EDIT } }
        : { data: { id: LEAD, stage_id: "s-2", position_in_stage: 500, updated_at: "2026-09-15T12:00:09.000Z" } },
    );
    await boardMounted();

    const { result } = renderHook(() => useLoseLead(PIPELINE), { wrapper });
    await act(() => result.current.mutateAsync({ leadId: LEAD, lostReason: "price" }));
    await boardRedesenhado(AFTER_OF_EDIT);

    await drag();

    expect(post).toHaveBeenLastCalledWith(
      `/api/v1/leads/${LEAD}/move`,
      expect.objectContaining({ expected_updated_at: AFTER_OF_EDIT }),
    );
  });

  it("after WIN, drag sends the updated_at that win returned", async () => {
    post.mockImplementation(async (url: string) =>
      url.endsWith("/win")
        ? { data: { id: LEAD, stage_id: "s-1", status: "won", updated_at: AFTER_OF_EDIT } }
        : { data: { id: LEAD, stage_id: "s-2", position_in_stage: 500, updated_at: "2026-09-15T12:00:09.000Z" } },
    );
    await boardMounted();

    const { result } = renderHook(() => useWinLead(PIPELINE), { wrapper });
    await act(() => result.current.mutateAsync({ leadId: LEAD }));
    await boardRedesenhado(AFTER_OF_EDIT);

    await drag();

    expect(post).toHaveBeenLastCalledWith(
      `/api/v1/leads/${LEAD}/move`,
      expect.objectContaining({ expected_updated_at: AFTER_OF_EDIT }),
    );
  });
});

const VISIBLE = "card-a";
const OCULTO_B = "card-b";
const OCULTO_C = "card-c";
const D_LOOSE = "card-d";

function card(id: string, stageId: string, postLocal: number, tags: string[] = []) {
  return {
    id,
    stage_id: stageId,
    position_in_stage: postLocal,
    updated_at: BEFORE,
    tags,
  } as BoardData["leads"][number];
}

function pipelineWhole(leads: BoardData["leads"]): BoardData {
  return {
    pipeline: { id: PIPELINE, settings: null } as unknown as BoardData["pipeline"],
    stages: [
      { id: "s-1", name: "New", position: 0 },
      { id: "s-2", name: "Contact", position: 1 },
    ] as unknown as BoardData["stages"],
    leads,
  };
}

async function buildWithFilter(pipeline: BoardData, visible: BoardData["leads"]): Promise<void> {
  qc.setQueryData<BoardData>(["board", PIPELINE], pipeline);
  render(
    <KanbanBoard
      pipelineId={PIPELINE}
      stages={pipeline.stages}
      leads={visible}
      pipeline={pipeline.pipeline}
    />,
    { wrapper },
  );
  await waitFor(() => expect(capturado.onDragEnd).not.toBeNull());
}


async function dragTo(resultLocal: unknown): Promise<void> {
  await act(async () => {
    capturado.onDragEnd?.(resultLocal);
  });
}

type BodyOfMove = { stage_id: string; position_in_stage: number };

function positionRecorded(): number {
  const calls = post.mock.calls as unknown as Array<[string, BodyOfMove]>;
  const last = calls[calls.length - 1];
  if (!last) throw new Error("o quadro não mandou POST /move nenhum");
  return last[1].position_in_stage;
}

function noneEmpateInStage(pipeline: BoardData, stageId: string, postLocal: number): void {
  const tied = pipeline.leads
    .filter((l) => l.stage_id === stageId && l.position_in_stage === postLocal)
    .map((l) => l.id);
  expect(tied).toEqual([]);
}

describe("releasing with the filter on does not tie the position with the hidden card", () => {
  it("at the end of another stage: records 1500, not 2000 from hidden card B", async () => {
    const pipeline = pipelineWhole([
      card(VISIBLE, "s-1", 1000, ["quente"]),
      card(OCULTO_B, "s-1", 2000),
      card(OCULTO_C, "s-1", 3000),
      card(D_LOOSE, "s-2", 1000, ["quente"]),
    ]);
    const visible = [
      card(VISIBLE, "s-1", 1000, ["quente"]),
      card(D_LOOSE, "s-2", 1000, ["quente"]),
    ];
    post.mockResolvedValue({ data: {} });
    await buildWithFilter(pipeline, visible);

    await dragTo({
      draggableId: D_LOOSE,
      source: { droppableId: "s-2", index: 0 },
      destination: { droppableId: "s-1", index: 1 },
      reason: "DROP",
      type: "DEFAULT",
      mode: "FLUID",
    });

    noneEmpateInStage(pipeline, "s-1", positionRecorded());
    expect(positionRecorded()).toBe(1500);
    expect(post).toHaveBeenCalledWith(
      `/api/v1/leads/${D_LOOSE}/move`,
      expect.objectContaining({ stage_id: "s-1", position_in_stage: 1500 }),
    );
  });

  it("reordering in the same step until the end: writes 2500, not the 3000 of the hidden card C", async () => {


    const pipeline = pipelineWhole([
      card(VISIBLE, "s-1", 1000, ["quente"]),
      card(OCULTO_B, "s-1", 2000),
      card(OCULTO_C, "s-1", 3000),
    ]);
    const visible = [card(VISIBLE, "s-1", 1000, ["quente"]), card(OCULTO_B, "s-1", 2000)];
    post.mockResolvedValue({ data: {} });
    await buildWithFilter(pipeline, visible);

    await dragTo({
      draggableId: VISIBLE,
      source: { droppableId: "s-1", index: 0 },
      destination: { droppableId: "s-1", index: 1 },
      reason: "DROP",
      type: "DEFAULT",
      mode: "FLUID",
    });

    noneEmpateInStage(pipeline, "s-1", positionRecorded());
    expect(positionRecorded()).toBe(2500);
  });

  it("without any hidden card, the position is as usual (the control cannot change)", async () => {


    const leads = [
      card(VISIBLE, "s-1", 1000),
      card(OCULTO_B, "s-1", 2000),
      card(D_LOOSE, "s-2", 1000),
    ];
    const pipeline = pipelineWhole(leads);
    post.mockResolvedValue({ data: {} });
    await buildWithFilter(pipeline, leads);

    await dragTo({
      draggableId: D_LOOSE,
      source: { droppableId: "s-2", index: 0 },
      destination: { droppableId: "s-1", index: 2 },
      reason: "DROP",
      type: "DEFAULT",
      mode: "FLUID",
    });

    noneEmpateInStage(pipeline, "s-1", positionRecorded());
    expect(positionRecorded()).toBe(3000);
  });
});
