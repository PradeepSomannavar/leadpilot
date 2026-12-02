import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import type { Pipeline, Stage } from "@/lib/kanban/types";

const dossies = vi.hoisted(() => ({ abertos: 0 }));

vi.mock("@hello-pangea/dnd", () => ({
  DragDropContext: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  Droppable: ({
    children,
  }: {
    children: (p: object, s: object) => React.ReactNode;
  }) => (
    <div>
      {children(
        { innerRef: () => {}, droppableProps: {}, placeholder: null },
        { isDraggingOver: false },
      )}
    </div>
  ),
  Draggable: ({
    children,
    isDragDisabled,
  }: {
    children: (p: object, s: object) => React.ReactNode;
    isDragDisabled?: boolean;
  }) => (
    <div data-drag-disabled={isDragDisabled ? "sim" : "nao"}>
      {children(
        { innerRef: () => {}, draggableProps: {}, dragHandleProps: null },
        { isDragging: false },
      )}
    </div>
  ),
}));
vi.mock("@/components/kanban/LeadDossier", () => ({
  LeadDossier: () => {
    dossies.abertos += 1;
    return <div data-testid="dossie-aberto" />;
  },
}));
vi.mock("@/hooks/auth/AuthProvider", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ user: { id: "u-1" } }),
  usePermission: () => true,
  useActiveOrg: () => ({ orgId: "org-1", role: "admin" }),
  useUser: () => ({ id: "u-1" }),
}));
vi.mock("@/hooks/inbox/useAssignableMembers", () => ({ useAssignableMembers: () => ({ data: [] }) }));
vi.mock("@/hooks/inbox/useAssignableAgents", () => ({ useAssignableAgents: () => ({ data: [] }) }));
vi.mock("@/hooks/leads/usePropostaEnviadaDoLead", () => ({
  usePropostaEnviadaDoLead: () => ({ data: null }),
}));
vi.mock("@/hooks/leads/useAtRiskLeads", () => ({ useAtRiskLeads: () => ({ data: null }) }));
vi.mock("@/hooks/leads/useReactivations", () => ({ useReactivations: () => ({ data: [] }) }));
vi.mock("@/lib/api/client", () => ({
  apiClient: { get: vi.fn(() => new Promise<never>(() => {})), post: vi.fn(), patch: vi.fn() },
}));

const BOARD = {
  pipeline: { id: "p-1", name: "Comercial 2025", settings: {}, is_archived: true },
  stages: [
    { id: "s-1", name: "New", position: 0, is_won: false, is_lost: false, is_archived: false },
  ],
  leads: [
    {
      id: "l-1",
      title: "Negócio antigo",
      stage_id: "s-1",
      position_in_stage: 1000,
      value_cents: null,
      recurring_value_cents: null,
      recurring_period: null,
      currency: null,
      tags: [],
      stage_changed_at: null,
      created_at: "2024-09-01T12:00:00.000Z",
      owner_kind: "user",
      owner_user_id: null,
      owner_agent_id: null,
      owner_agent: null,
      next_action: null,
      score: null,
      status: "open",
      organization_id: "org-1",
      pipeline_id: "p-1",
      custom_fields: {},
    },
  ],
};

async function buildBoard(onlyReading: boolean, leadInitial?: string) {
  dossies.abertos = 0;
  const { KanbanBoard } = await import("@/components/kanban/KanbanBoard");
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <KanbanBoard
        pipelineId="p-1"
        pipeline={BOARD.pipeline as unknown as Pipeline}
        stages={BOARD.stages as unknown as Stage[]}
        leads={BOARD.leads as never}
        somenteLeitura={onlyReading}
        leadInicial={leadInitial}
      />
    </QueryClientProvider>,
  );
}

describe("the frame of an archived funnel (#1298, item 1)", () => {
  it("does not offer the card actions menu or the selection box", async () => {
    await buildBoard(true);

    expect(screen.queryByRole("button", { name: "Deal actions" })).toBeNull();
    expect(screen.queryByRole("checkbox")).toBeNull();

    expect(document.querySelector('[data-drag-disabled="sim"]')).not.toBeNull();
  });

  it("clicking on the card does not open the dossier — which would have writing actions", async () => {
    const user = userEvent.setup();
    await buildBoard(true);

    await user.click(screen.getByRole("button", { name: "Negócio antigo" }));
    expect(dossies.abertos).toBe(0);
  });

  it("the deep link `?lead=` also does not open the dossier in the archived funnel", async () => {
    await buildBoard(true, "l-1");
    expect(dossies.abertos).toBe(0);
  });

  it("in funnel vivo the deep link `?lead=` opens the dossier", async () => {
    await buildBoard(false, "l-1");
    expect(dossies.abertos).toBeGreaterThan(0);
  });

  it("in funnel vivo the card continues with menu, box and dossier", async () => {
    const user = userEvent.setup();
    await buildBoard(false);

    expect(screen.getByRole("button", { name: "Deal actions" })).toBeTruthy();
    expect(screen.getAllByRole("checkbox")).toHaveLength(2);
    expect(document.querySelector('[data-drag-disabled="nao"]')).not.toBeNull();
    await user.click(screen.getByRole("button", { name: "Negócio antigo" }));
    expect(dossies.abertos).toBe(1);
  });
});
