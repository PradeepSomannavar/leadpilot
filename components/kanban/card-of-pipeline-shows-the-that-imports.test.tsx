import { DragDropContext, Droppable } from "@hello-pangea/dnd";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { buildCardInput } from "@/lib/kanban/card-state";
import type { Lead } from "@/lib/types/leads";

import { KanbanCard } from "./KanbanCard";

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (text: string) => text }));
vi.mock("@/hooks/auth/AuthProvider", () => ({
  usePermission: () => true,
  useUser: () => ({ id: "u-1" }),
  useActiveOrg: () => ({ orgId: "o-1", currency: "BRL" }),
}));
vi.mock("./EditLeadDialog", () => ({ EditLeadDialog: () => null }));
vi.mock("./LoseLeadDialog", () => ({ LoseLeadDialog: () => null }));
vi.mock("./MoveToOtherPipelineDialog", () => ({ MoveToOtherPipelineDialog: () => null }));
vi.mock("@/hooks/kanban/useUpdateLead", () => ({
  useWinLead: () => ({ mutate: vi.fn(), isPending: false }),
  useEditLead: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock("@/hooks/inbox/useAssignableMembers", () => ({
  useAssignableMembers: () => ({ data: [] }),
}));
vi.mock("@/hooks/kanban/useAssignableAgents", () => ({
  useAssignableAgents: () => ({ data: [] }),
}));
vi.mock("@/lib/api/client", () => ({
  apiClient: { post: vi.fn(), get: vi.fn(), patch: vi.fn() },
}));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn() } }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

const NOW = new Date("2026-11-07T12:00:00Z");
const ENTRY_IN_STAGE = "2026-11-02T12:00:00Z";
const LAST_MESSAGE = "2026-11-07T11:30:00Z";

const LEAD: Lead = {
  id: "l-1",
  title: "ACME — renovação anual",
  value_cents: 250_000,
  recurring_value_cents: null,
  recurring_period: null,
  currency: "BRL",
  tags: [],
  stage_changed_at: ENTRY_IN_STAGE,
  created_at: ENTRY_IN_STAGE,
  owner_kind: "user",
  owner_user_id: "u-1",
  owner_agent_id: null,
  owner_agent: null,
  next_action: null,
  score: null,
  contact_id: "c-1",
  contact_phone: "+55 11 98888-7777",
  contact_email: null,
  contact_links: [],
  conversa: {
    id: "conv-1",
    preview: "Quero saber o preço do plano anual",
    last_message_at: LAST_MESSAGE,
    unread: 0,
  },
  tarefas: [],
} as unknown as Lead;

function mount(lead: Lead = LEAD) {
  const customer = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const card = buildCardInput(lead, {
    stageName: "Negociação",
    ownerNames: new Map([["u-1", "Marcos"]]),
    coolingIds: new Set<string>(),
    reactivations: new Map(),
    canonicalTags: [],
    now: NOW,
  });
  return render(
    <QueryClientProvider client={customer}>
      <DragDropContext onDragEnd={() => undefined}>
        <Droppable droppableId="etapa-1" type="LEAD">
          {() => (
            <div>
              <KanbanCard card={card} lead={lead} index={0} pipelineId="p-1" etapas={[]} />
            </div>
          )}
        </Droppable>
      </DragDropContext>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ now: NOW.getTime(), shouldAdvanceTime: true });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("The pipeline card shows what matters (#3945, slice 1)", () => {
  it("⭐ WHAT IT IS WORTH — deal value, not a dash", () => {
    mount();

    const value = screen.getByTestId("card-valor");
    expect(value).toHaveTextContent(/2\.500/);
    expect(value).not.toHaveTextContent("—");
  });

  it("⭐ WHAT IT IS WORTH, recurring — monthly fee beside it, never added", () => {
    mount({
      ...LEAD,
      recurring_value_cents: 50_000,
      recurring_period: "monthly",
    } as Lead);

    const valueLocal = screen.getByTestId("card-valor");
    expect(valueLocal).toHaveTextContent(/2\.500/);
    expect(valueLocal).toHaveTextContent(/500/);
    expect(valueLocal).not.toHaveTextContent(/3\.000/);
  });

  it("⭐ WHAT THEY SAID — last message on the card with its timestamp", () => {
    const { container } = mount();

    expect(screen.getByText("Quero saber o preço do plano anual")).toBeInTheDocument();
    const time = container.querySelector("[data-hora-da-mensagem]");
    expect(time).toBeTruthy();
    expect(time!.textContent).toMatch(/^\d{2}:\d{2}$/);
  });

  it("⭐ WHO HANDLES IT — human owner's name, not unassigned", () => {
    const { container } = mount();

    const cardLocal = container.querySelector('[data-densidade="confortavel"]') as HTMLElement;
    expect(within(cardLocal).getByText(/Marcos/)).toBeInTheDocument();
    expect(within(cardLocal).queryByText("No owner")).toBeNull();
  });

  it("⭐ WHO HANDLES IT, AI — agent appears with name and version", () => {
    const { container } = mount({
      ...LEAD,
      owner_kind: "ai",
      owner_user_id: null,
      owner_agent_id: "a-1",
      owner_agent: { id: "a-1", name: "Atendente ACME", version_number: 3 },
    } as unknown as Lead);

    const cardLocal2 = container.querySelector('[data-densidade="confortavel"]') as HTMLElement;
    expect(within(cardLocal2).getByText(/Atendente ACME/)).toBeInTheDocument();
    expect(within(cardLocal2).getByLabelText("Owner: Atendente ACME · v3")).toBeInTheDocument();
  });

  it("⭐ TIME IN STAGE — counts from stage ENTRY", () => {
    const { container } = mount();

    const cardLocal3 = container.querySelector('[data-densidade="confortavel"]') as HTMLElement;
    expect(within(cardLocal3).getByText(/5d in Negociação/)).toBeInTheDocument();
  });
});
