import { readFileSync } from "node:fs";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { BoardData, Stage } from "@/lib/kanban/types";
import type { Lead } from "@/lib/types/leads";


const role = vi.hoisted(() => ({ podeMover: true }));

vi.mock("@hello-pangea/dnd", () => ({
  DragDropContext: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  Droppable: ({ children }: { children: (p: unknown, s: unknown) => ReactNode }) =>
    children({ innerRef: () => {}, droppableProps: {}, placeholder: null }, { isDraggingOver: false }),
  Draggable: ({ children }: { children: (p: unknown, s: unknown) => ReactNode }) =>
    children({ innerRef: () => {}, draggableProps: {}, dragHandleProps: {} }, { isDragging: false }),
}));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (text: string) => text }));
vi.mock("@/hooks/auth/AuthProvider", () => ({
  usePermission: (key: string) => key === "pipeline.move_card" && role.podeMover,
  useMoedaDaOrgAtiva: () => null,
}));
vi.mock("@/hooks/inbox/useAssignableMembers", () => ({ useAssignableMembers: () => ({ data: [] }) }));
vi.mock("@/hooks/kanban/useAssignableAgents", () => ({ useAssignableAgents: () => ({ data: [] }) }));
vi.mock("@/hooks/leads/useAtRiskLeads", () => ({ useAtRiskLeads: () => ({ data: null }) }));
vi.mock("@/hooks/leads/useReactivations", () => ({ useReactivations: () => ({ data: [] }) }));
vi.mock("@/components/kanban/EditLeadDialog", () => ({ EditLeadDialog: () => null }));
vi.mock("@/components/kanban/MoveToOtherPipelineDialog", () => ({ MoveToOtherPipelineDialog: () => null }));
vi.mock("@/components/feedback/ApiErrorToast", () => ({ showApiError: vi.fn() }));
vi.mock("@/components/kanban/LeadDossier", () => ({
  LeadDossier: (p: { etapas?: Pick<Stage, "id" | "name">[]; onMudarEtapa?: (stageId: string) => void }) => (
    <div data-testid="dossie">
      {p.etapas?.map((e) => (
        <button key={e.id} type="button" onClick={() => p.onMudarEtapa?.(e.id)}>
          {`Dossier → ${e.name}`}
        </button>
      ))}
    </div>
  ),
}));

import { EtapaNoDossie } from "@/components/kanban/EtapaNoDossie";
import { KanbanBoard } from "@/components/kanban/KanbanBoard";


window.HTMLElement.prototype.scrollIntoView = vi.fn();
window.HTMLElement.prototype.hasPointerCapture = vi.fn(() => false);
window.HTMLElement.prototype.setPointerCapture = vi.fn();
window.HTMLElement.prototype.releasePointerCapture = vi.fn();

const stagesSelector = [
  { id: "s-novo", name: "Novo Lead" },
  { id: "s-neg", name: "Negociando" },
  { id: "s-perdeu", name: "Perdemos" },
];

function buildSelector(extra: Partial<Parameters<typeof EtapaNoDossie>[0]> = {}) {
  const onChange = vi.fn();
  render(<EtapaNoDossie etapaAtual="s-novo" etapas={stagesSelector} podeMover onMudar={onChange} {...extra} />);
  return onChange;
}

describe("dossier — the Funnel Stage selector", () => {
  it("shows the current stage in a selector with the funnel stages, in order", async () => {
    buildSelector();
    const user = userEvent.setup();
    const selector = screen.getByRole("combobox", { name: "Pipeline stage" });
    expect(selector.textContent).toContain("Novo Lead");
    await user.click(selector);
    const options = (await screen.findAllByRole("option")).map((o) => o.textContent);
    expect(options).toEqual(["Novo Lead", "Negociando", "Perdemos"]);
  });

  it("choosing another stage — including the loss stage — requests the movement from the caller, with the stage id", async () => {

    const onChange = buildSelector();
    const user = userEvent.setup();
    await user.click(screen.getByRole("combobox", { name: "Pipeline stage" }));
    await user.click(await screen.findByRole("option", { name: "Perdemos" }));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith("s-perdeu");
  });

  it("choosing the stage you are already in does not move", async () => {
    const onChange = buildSelector();
    const user = userEvent.setup();
    await user.click(screen.getByRole("combobox", { name: "Pipeline stage" }));
    await user.click(await screen.findByRole("option", { name: "Novo Lead" }));
    expect(onChange).not.toHaveBeenCalled();
  });

  it("Without permission to move, the step text remains — without a selector that would refuse on click", () => {
    buildSelector({ podeMover: false });
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
    expect(screen.getByText("Novo Lead")).toBeInTheDocument();
  });

  it("without the list of steps, there is also the text", () => {
    buildSelector({ etapas: [] });
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
  });
});


const PIPELINE = "p-1";
const UPDATED_AT = "2026-10-20T12:00:00.000Z";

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
    created_by_user_id: null,
    external_id: null,
    custom_fields: {},
    tags: [],
    created_at: UPDATED_AT,
    updated_at: UPDATED_AT,
  } as Lead;
}

const STAGES = [stage("s-1", "Income", 0), stage("s-2", "Contact", 1), stage("s-3", "Lost", 2, { is_lost: true })];
const MOVED = lead("l-1", "s-1", 1000);
const VISIBLE_IN_CONTACT = lead("l-2", "s-2", 1000);

const HIDDEN_IN_CONTACT = lead("l-3", "s-2", -5000);

let qc: QueryClient;
let fetchMock: ReturnType<typeof vi.fn>;

function answerJson(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

function movesSent(): Array<{ url: string; corpo: Record<string, unknown> }> {
  return fetchMock.mock.calls
    .filter(([url, init]) => String(url).endsWith("/move") && (init as RequestInit)?.method === "POST")
    .map(([url, init]) => ({ url: String(url), corpo: JSON.parse(String((init as RequestInit).body)) }));
}

async function openDossierDoMoved(user: ReturnType<typeof userEvent.setup>) {
  const visible = [MOVED, VISIBLE_IN_CONTACT];
  const pipeline: BoardData = {
    pipeline: { id: PIPELINE, settings: {} } as unknown as BoardData["pipeline"],
    stages: STAGES,
    leads: [...visible, HIDDEN_IN_CONTACT],
  };
  qc.setQueryData<BoardData>(["board", PIPELINE], pipeline);
  render(
    <QueryClientProvider client={qc}>
      <KanbanBoard pipelineId={PIPELINE} stages={STAGES} leads={visible} pipeline={pipeline.pipeline} />
    </QueryClientProvider>,
  );
  await user.click(screen.getByText(MOVED.title));
  await screen.findByTestId("dossie");
}

describe("the table moves through the dossier with the Move to… rule.", () => {
  beforeEach(() => {
    role.podeMover = true;
    qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    fetchMock = vi.fn(async (urlLocal: string, init?: RequestInit) =>
      init?.method === "POST"
        ? answerJson(200, { data: { ...MOVED, stage_id: "s-2", updated_at: "2026-10-20T12:00:01.000Z" } })
        : new Promise<Response>(() => {}),
    );
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("enters the TOP of the entire stage (frame cache), with the updated_at of the card", async () => {
    const user = userEvent.setup();
    await openDossierDoMoved(user);
    await user.click(screen.getByRole("button", { name: "Dossier → Contact" }));

    await waitFor(() => expect(movesSent()).toHaveLength(1));
    expect(movesSent()[0]).toEqual({
      url: `/api/v1/leads/${MOVED.id}/move`,
      corpo: { stage_id: "s-2", position_in_stage: -6000, expected_updated_at: UPDATED_AT },
    });
  });

  it("the loss step opens the frame motif window, and the move only exits with the motif", async () => {
    const user = userEvent.setup();
    await openDossierDoMoved(user);
    await user.click(screen.getByRole("button", { name: "Dossier → Lost" }));

    const windowLocal = await screen.findByRole("dialog", { name: "Mark as lost" });
    expect(movesSent()).toHaveLength(0);

    const reason = windowLocal.querySelector<HTMLInputElement>('input[type="radio"]')!;
    await user.click(reason);
    await user.click(screen.getByRole("button", { name: "Confirm" }));

    await waitFor(() => expect(movesSent()).toHaveLength(1));
    expect(movesSent()[0]?.corpo).toMatchObject({ stage_id: "s-3", lost_reason: reason.value });
  });

  it("rejecting mandatory fields opens the table fields window", async () => {
    fetchMock.mockImplementation(async (urlLocal: string, init?: RequestInit) =>
      init?.method === "POST"
        ? answerJson(422, {
            error: {
              code: "required_fields_missing",
              message: "Faltam campos",
              details: { faltando: [{ chave: "cpf", rotulo: "CPF" }] },
            },
          })
        : new Promise<Response>(() => {}),
    );
    const user = userEvent.setup();
    await openDossierDoMoved(user);
    await user.click(screen.getByRole("button", { name: "Dossier → Contact" }));

    expect(await screen.findByRole("dialog", { name: "Required fields" })).toBeTruthy();
  });
});

describe("the real dossier mounts the selector with this thread", () => {


  const dossier = readFileSync("components/kanban/LeadDossier.tsx", "utf8");

  it("passes onChangeStep to the selector, with permission to move card", () => {
    expect(dossier).toMatch(/<EtapaNoDossie[\s\S]*?onMudar=\{onMudarEtapa\}/);
    expect(dossier).toMatch(/usePermission\("pipeline\.move_card"\)/);
  });
});
