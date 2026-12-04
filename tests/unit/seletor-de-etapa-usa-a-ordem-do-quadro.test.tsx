import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, renderHook, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { BoardData, Stage } from "@/lib/kanban/types";
import type { Lead } from "@/lib/types/leads";

vi.mock("@hello-pangea/dnd", () => ({
  DragDropContext: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  Droppable: ({ children }: { children: (p: unknown, s: unknown) => ReactNode }) =>
    children({ innerRef: () => {}, droppableProps: {}, placeholder: null }, { isDraggingOver: false }),
  Draggable: ({ children }: { children: (p: unknown, s: unknown) => ReactNode }) =>
    children({ innerRef: () => {}, draggableProps: {}, dragHandleProps: {} }, { isDragging: false }),
}));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (text: string) => text }));
vi.mock("@/hooks/auth/AuthProvider", () => ({
  usePermission: () => true,
  useMoedaDaOrgAtiva: () => null,
}));
vi.mock("@/hooks/inbox/useAssignableMembers", () => ({ useAssignableMembers: () => ({ data: [] }) }));
vi.mock("@/hooks/kanban/useAssignableAgents", () => ({ useAssignableAgents: () => ({ data: [] }) }));
vi.mock("@/hooks/leads/useAtRiskLeads", () => ({ useAtRiskLeads: () => ({ data: null }) }));
vi.mock("@/hooks/leads/useReactivations", () => ({ useReactivations: () => ({ data: [] }) }));
vi.mock("@/components/kanban/LeadDossier", () => ({ LeadDossier: () => null }));
vi.mock("@/components/kanban/EditLeadDialog", () => ({ EditLeadDialog: () => null }));
vi.mock("@/components/kanban/MoveToOtherPipelineDialog", () => ({ MoveToOtherPipelineDialog: () => null }));
vi.mock("@/components/feedback/ApiErrorToast", () => ({ showApiError: vi.fn() }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() } }));
vi.mock("@/lib/api/client", () => ({
  apiClient: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), put: vi.fn(), delete: vi.fn() },
}));

import { KanbanBoard } from "@/components/kanban/KanbanBoard";
import { KanbanCardActions } from "@/components/kanban/KanbanCardActions";
import { chaveDoQuadro } from "@/hooks/kanban/useBoard";
import { chaveDoFunil } from "@/hooks/pipelines/useAgentMapping";
import { useArquivarEtapa, useEditarEtapa } from "@/hooks/pipelines/useStages";
import { apiClient } from "@/lib/api/client";

const PIPELINE = "p-1";
const UPDATED_AT = "2026-11-07T12:00:00.000Z";

function stage(id: string, name: string, position: number, extra: Partial<Stage> = {}): Stage {
  return {
    id,
    organization_id: "o-1",
    pipeline_id: PIPELINE,
    name,
    slug: id,
    position,
    color: null,
    is_won: false,
    is_lost: false,
    is_archived: false,
    expected_duration_hours: null,
    ...extra,
  };
}

function lead(id: string, stageId: string, post: number): Lead {
  return {
    id,
    organization_id: "o-1",
    pipeline_id: PIPELINE,
    stage_id: stageId,
    contact_id: null,
    title: `Negócio ${id}`,
    description: null,
    status: "open",
    lost_reason: null,
    position_in_stage: post,
    value_cents: null,
    currency: null,
    owner_user_id: null,
    owner_kind: null,
    owner_agent_id: null,
    assigned_at: null,
    last_activity_at: null,
    stage_changed_at: UPDATED_AT,
    expected_close_date: null,
    closed_at: null,
    source: "manual",
    source_metadata: {},
    external_id: null,
    custom_fields: {},
    tags: [],
    created_at: UPDATED_AT,
    updated_at: UPDATED_AT,




  } as unknown as Lead;
}

const DESORDENADAS: Stage[] = [
  stage("s-3", "Negociação", 3000),
  stage("s-0", "Coluna antiga", 500, { is_archived: true }),
  stage("s-1", "Income", 1000),
  stage("s-2", "Contact", 2000),
];

const EXPECTED = ["s-1", "s-2", "s-3"];

let qc: QueryClient;

function withQuery(child: ReactNode) {
  return <QueryClientProvider client={qc}>{child}</QueryClientProvider>;
}

function buildBoard() {
  const pipeline: BoardData = {
    pipeline: { id: PIPELINE, settings: {} } as unknown as BoardData["pipeline"],
    stages: DESORDENADAS,
    leads: [lead("l-1", "s-1", 1000), lead("l-2", "s-2", 1000)],
  };
  qc.setQueryData<BoardData>(chaveDoQuadro(PIPELINE), pipeline);
  render(
    withQuery(
      <KanbanBoard
        pipelineId={PIPELINE}
        stages={DESORDENADAS}
        leads={pipeline.leads}
        pipeline={pipeline.pipeline}
      />,
    ),
  );
}


function columns(): string[] {
  return Array.from(document.querySelectorAll("[data-etapa-do-quadro]")).map(
    (el) => el.getAttribute("data-etapa-do-quadro") ?? "",
  );
}


function itemsSelector(): string[] {
  const names = new Set(DESORDENADAS.map((e) => e.name));
  return Array.from(document.querySelectorAll('[role="menuitem"]'))
    .map((el) => (el.textContent ?? "").trim())
    .filter((text) => names.has(text));
}

beforeEach(() => {
  qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  vi.mocked(apiClient.patch).mockResolvedValue({});
  vi.mocked(apiClient.delete).mockResolvedValue({});
  vi.stubGlobal(
    "fetch",
    vi.fn(() => new Promise<Response>(() => {})),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("the order of the funnel is the same: board and card selector", () => {
  it("the COLUMNS follow `position`, even when they arrive scrambled, and the deactivated step does not become a column", async () => {
    buildBoard();

    await waitFor(() => expect(columns()).toEqual(EXPECTED));
    expect(columns()).not.toContain("s-0");
  });

  it("the card's \"Move to…\" selector uses the SAME order as the board and hides the current step", async () => {
    const user = userEvent.setup();
    buildBoard();
    await waitFor(() => expect(columns()).toEqual(EXPECTED));

    const card = screen.getByRole("group", { name: "Business: Negócio l-1" });
    const button = Array.from(card.querySelectorAll("button")).find(
      (b) => b.getAttribute("aria-label") === "Deal actions",
    )!;
    await user.click(button);
    await screen.findByRole("menuitem", { name: "Edit" });



    expect(itemsSelector()).toEqual(["Contact", "Negociação"]);
    expect(itemsSelector()).not.toContain("Coluna antiga");
  });

  it("business in a deactivated stage still has OUTPUT: the selector offers all active ones, in the order of the table", async () => {
    const user = userEvent.setup();
    render(
      withQuery(
        <KanbanCardActions
          lead={lead("l-9", "s-0", 1000)}
          pipelineId={PIPELINE}
          etapas={DESORDENADAS}
          onMoverPara={() => {}}
        />,
      ),
    );


    await user.click(screen.getByRole("button", { name: "Deal actions" }));
    await screen.findByRole("menuitem", { name: "Edit" });

    expect(itemsSelector()).toEqual(["Income", "Contact", "Negociação"]);
  });
});

describe("write step in Settings comes to the board", () => {
  it("reordering and deactivating invalidate the QUADRO cache, not just that of the steps screen", async () => {
    qc.setQueryData(chaveDoQuadro(PIPELINE), { pipeline: {}, stages: [], leads: [] });
    qc.setQueryData(chaveDoFunil(PIPELINE), { etapas: [] });

    const edit = renderHook(() => useEditarEtapa(PIPELINE), { wrapper: ({ children }) => withQuery(children) });
    await act(async () => {
      await edit.result.current.mutateAsync({ stageId: "s-3", patch: { depois_de: "s-1" } });
    });

    expect(apiClient.patch).toHaveBeenCalledWith(
      `/api/v1/pipelines/${PIPELINE}/stages/s-3`,
      { depois_de: "s-1" },
    );
    expect(qc.getQueryState(chaveDoQuadro(PIPELINE))?.isInvalidated).toBe(true);
    expect(qc.getQueryState(chaveDoFunil(PIPELINE))?.isInvalidated).toBe(true);

    const archive = renderHook(() => useArquivarEtapa(PIPELINE), {
      wrapper: ({ children }) => withQuery(children),
    });
    qc.setQueryData(chaveDoQuadro(PIPELINE), { pipeline: {}, stages: [], leads: [] });
    await act(async () => {
      await archive.result.current.mutateAsync({ stageId: "s-2", destinoId: "s-1" });
    });

    expect(apiClient.delete).toHaveBeenCalledWith(
      `/api/v1/pipelines/${PIPELINE}/stages/s-2?destino=s-1`,
    );
    expect(qc.getQueryState(chaveDoQuadro(PIPELINE))?.isInvalidated).toBe(true);
  });
});
