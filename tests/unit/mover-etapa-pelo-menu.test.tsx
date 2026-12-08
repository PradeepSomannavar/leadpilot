import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { BoardData, Stage } from "@/lib/kanban/types";
import type { Lead } from "@/lib/types/leads";

const capturado = vi.hoisted(() => ({
  onDragEnd: null as ((r: unknown) => void) | null,
}));
const role = vi.hoisted(() => ({ podeMover: true }));

vi.mock("@hello-pangea/dnd", () => ({
  DragDropContext: ({ onDragEnd, children }: { onDragEnd: (r: unknown) => void; children: ReactNode }) => {
    capturado.onDragEnd = onDragEnd;
    return <div>{children}</div>;
  },
  Droppable: ({ children }: { children: (p: unknown, s: unknown) => ReactNode }) =>
    children({ innerRef: () => {}, droppableProps: {}, placeholder: null }, { isDraggingOver: false }),
  Draggable: ({ children }: { children: (p: unknown, s: unknown) => ReactNode }) =>
    children({ innerRef: () => {}, draggableProps: {}, dragHandleProps: {} }, { isDragging: false }),
}));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (text: string) => text }));
vi.mock("@/hooks/auth/AuthProvider", () => ({
  usePermission: (key: string) => key === "pipeline.move_card" && role.podeMover,

  useActiveOrgCurrency: () => null,
}));
vi.mock("@/hooks/inbox/useAssignableMembers", () => ({ useAssignableMembers: () => ({ data: [] }) }));
vi.mock("@/hooks/kanban/useAssignableAgents", () => ({ useAssignableAgents: () => ({ data: [] }) }));
vi.mock("@/hooks/leads/useAtRiskLeads", () => ({ useAtRiskLeads: () => ({ data: null }) }));
vi.mock("@/hooks/leads/useReactivations", () => ({ useReactivations: () => ({ data: [] }) }));
vi.mock("@/components/kanban/LeadDossier", () => ({ LeadDossier: () => null }));
vi.mock("@/components/kanban/EditLeadDialog", () => ({ EditLeadDialog: () => null }));
vi.mock("@/components/kanban/MoveToOtherPipelineDialog", () => ({ MoveToOtherPipelineDialog: () => null }));
vi.mock("@/components/feedback/ApiErrorToast", () => ({ showApiError: vi.fn() }));

import { KanbanBoard } from "@/components/kanban/KanbanBoard";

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

function lead(id: string, stageId: string, post: number, extra: Partial<Lead> = {}): Lead {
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
    ...extra,
  } as Lead;
}

const STAGES = [
  stage("s-1", "Income", 0),
  stage("s-2", "Contact", 1),
  stage("s-3", "Lost", 2, { is_lost: true }),
];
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

function build(visible: Lead[] = [MOVED, VISIBLE_IN_CONTACT]) {
  const pipeline: BoardData = {
    pipeline: { id: PIPELINE, settings: {} } as unknown as BoardData["pipeline"],
    stages: STAGES,
    leads: [...visible, HIDDEN_IN_CONTACT],
  };
  qc.setQueryData<BoardData>(["board", PIPELINE], pipeline);
  render(
    <QueryClientProvider client={qc}>
      <KanbanBoard
        pipelineId={PIPELINE}
        stages={STAGES}
        leads={visible}
        pipeline={pipeline.pipeline}
      />
    </QueryClientProvider>,
  );
}

async function openMenuMoved(user: ReturnType<typeof userEvent.setup>, target: Lead = MOVED) {
  const card = screen.getByRole("group", { name: `Deal: ${target.title}` });
  const button = Array.from(card.querySelectorAll("button")).find(
    (b) => b.getAttribute("aria-label") === "Deal actions",
  )!;
  await user.click(button);
  await screen.findByRole("menuitem", { name: "Edit" });
}

beforeEach(() => {
  role.podeMover = true;
  capturado.onDragEnd = null;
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

describe("Move to… in the card menu", () => {
  it("lists the other steps and sends the move to the TOP of the ENTIRE step (#3461), with the updated_at of the card", async () => {
    const user = userEvent.setup();
    build();
    await openMenuMoved(user);

    expect(screen.getByText("Move to…")).toBeTruthy();
    expect(screen.queryByRole("menuitem", { name: "Income" })).toBeNull();
    await user.click(screen.getByRole("menuitem", { name: "Contact" }));

    await waitFor(() => expect(movesSent()).toHaveLength(1));
    const [move] = movesSent();
    expect(move?.url).toBe(`/api/v1/leads/${MOVED.id}/move`);
    expect(move?.corpo).toEqual({
      stage_id: "s-2",
      position_in_stage: -6000,
      expected_updated_at: UPDATED_AT,
    });
  });

  it("loss step without reason opens the reason window, and the move only leaves with it", async () => {
    const user = userEvent.setup();
    build();
    await openMenuMoved(user);
    await user.click(screen.getByRole("menuitem", { name: "Lost" }));

    const window = await screen.findByRole("dialog", { name: "Mark as lost" });
    expect(movesSent()).toHaveLength(0);

    const reason = window.querySelector<HTMLInputElement>('input[type="radio"]')!;
    await user.click(reason);
    await user.click(screen.getByRole("button", { name: "Confirm" }));

    await waitFor(() => expect(movesSent()).toHaveLength(1));
    expect(movesSent()[0]?.corpo).toMatchObject({ stage_id: "s-3", lost_reason: reason.value });
  });

  it("rejecting mandatory fields that comes back from the menu opens the fields window", async () => {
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
    build();
    await openMenuMoved(user);
    await user.click(screen.getByRole("menuitem", { name: "Contact" }));

    expect(await screen.findByRole("dialog", { name: "Required fields" })).toBeTruthy();
  });

  it("those who cannot move the card do not see the list of steps", async () => {
    role.podeMover = false;
    const user = userEvent.setup();
    build();
    await openMenuMoved(user);

    expect(screen.queryByText("Move to…")).toBeNull();
    expect(screen.queryByRole("menuitem", { name: "Contact" })).toBeNull();
  });

  it("dragging to the loss step also asks for the reason, instead of sending the move without it", async () => {
    build();
    await waitFor(() => expect(capturado.onDragEnd).not.toBeNull());

    await act(async () => {
      capturado.onDragEnd?.({
        draggableId: MOVED.id,
        source: { droppableId: "s-1", index: 0 },
        destination: { droppableId: "s-3", index: 0 },
        reason: "DROP",
        type: "DEFAULT",
        mode: "FLUID",
      });
    });

    expect(await screen.findByRole("dialog", { name: "Mark as lost" })).toBeTruthy();
    expect(movesSent()).toHaveLength(0);
  });

  it("business reopened with reason for previous loss: Perdido opens the window instead of reusing the old reason", async () => {
    const reopened = lead("l-9", "s-1", 2000, { status: "open", lost_reason: "price" });
    const user = userEvent.setup();
    build([MOVED, VISIBLE_IN_CONTACT, reopened]);
    await openMenuMoved(user, reopened);
    await user.click(screen.getByRole("menuitem", { name: "Lost" }));

    expect(await screen.findByRole("dialog", { name: "Mark as lost" })).toBeTruthy();
    expect(movesSent()).toHaveLength(0);
  });

  it("control: reordering within the loss column uses the motif the card already has, without a window", async () => {
    const lost = lead("l-7", "s-3", 1000, { status: "lost", lost_reason: "price" });
    const lostB = lead("l-8", "s-3", 2000, { status: "lost", lost_reason: "no_response" });
    build([MOVED, lost, lostB]);
    await waitFor(() => expect(capturado.onDragEnd).not.toBeNull());

    await act(async () => {
      capturado.onDragEnd?.({
        draggableId: lost.id,
        source: { droppableId: "s-3", index: 0 },
        destination: { droppableId: "s-3", index: 1 },
        reason: "DROP",
        type: "DEFAULT",
        mode: "FLUID",
      });
    });

    await waitFor(() => expect(movesSent()).toHaveLength(1));
    expect(screen.queryByRole("dialog", { name: "Mark as lost" })).toBeNull();
    expect(movesSent()[0]?.corpo).not.toHaveProperty("lost_reason");
  });

  it("Canceling the reason window does not move anything, and the chosen reason does not leak into the next deal", async () => {
    const user = userEvent.setup();
    build();
    await openMenuMoved(user);
    await user.click(screen.getByRole("menuitem", { name: "Lost" }));
    const window = await screen.findByRole("dialog", { name: "Mark as lost" });
    await user.click(window.querySelector<HTMLInputElement>('input[type="radio"]')!);
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Mark as lost" })).toBeNull());
    expect(movesSent()).toHaveLength(0);

    await openMenuMoved(user, VISIBLE_IN_CONTACT);
    await user.click(screen.getByRole("menuitem", { name: "Lost" }));
    const other = await screen.findByRole("dialog", { name: "Mark as lost" });
    expect(Array.from(other.querySelectorAll<HTMLInputElement>('input[type="radio"]')).some((r) => r.checked)).toBe(false);
    expect((screen.getByRole("button", { name: "Confirm" }) as HTMLButtonElement).disabled).toBe(true);
    expect(movesSent()).toHaveLength(0);
  });

  it("loss with reason that returns with missing fields: resending the fields window still takes the reason", async () => {
    let posts = 0;
    fetchMock.mockImplementation(async (urlLocal: string, init?: RequestInit) => {
      if (init?.method !== "POST") return new Promise<Response>(() => {});
      posts += 1;
      return posts === 1
        ? answerJson(422, {
            error: {
              code: "required_fields_missing",
              message: "Faltam campos",
              details: { faltando: [{ chave: "cpf", rotulo: "CPF" }] },
            },
          })
        : answerJson(200, { data: { ...MOVED, stage_id: "s-3", status: "lost" } });
    });
    const user = userEvent.setup();
    build();
    await openMenuMoved(user);
    await user.click(screen.getByRole("menuitem", { name: "Lost" }));
    const window = await screen.findByRole("dialog", { name: "Mark as lost" });
    const reason = window.querySelector<HTMLInputElement>('input[type="radio"]')!;
    await user.click(reason);
    await user.click(screen.getByRole("button", { name: "Confirm" }));

    await screen.findByRole("dialog", { name: "Required fields" });
    await user.type(screen.getByRole("textbox", { name: "CPF" }), "123");
    await user.click(screen.getByRole("button", { name: "Move now" }));

    await waitFor(() => expect(movesSent()).toHaveLength(2));
    expect(movesSent()[0]?.corpo).toMatchObject({ lost_reason: reason.value });
    expect(movesSent()[1]?.corpo).toMatchObject({
      stage_id: "s-3",
      lost_reason: reason.value,
      custom_fields: { cpf: "123" },
    });
  });
});
