import { DragDropContext, Droppable } from "@hello-pangea/dnd";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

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

const NOW = new Date("2026-10-27T12:00:00Z");
const ENTRY_IN_STAGE = "2026-10-22T12:00:00Z";

const LEAD = {
  id: "l-1",
  title: "Proposta da ACME — renovação anual de contrato",
  value_cents: 250_000,
  currency: "BRL",
  tags: ["vip"],
  stage_changed_at: ENTRY_IN_STAGE,
  created_at: ENTRY_IN_STAGE,
  owner_kind: "user",
  owner_user_id: "u-1",
  owner_agent_id: null,
  owner_agent: null,
  owner_user: { full_name: "Marcos" },
  next_action: null,
  score: null,
  contact_id: "c-1",
  contact_phone: "+55 11 98888-7777",
  contact_email: "ana@exemplo.com",
  contact_links: [],
  conversa: {
    id: "conv-1",
    preview: "Quero saber o preço",
    last_message_at: "2026-10-26T10:00:00Z",
    unread: 0,
  },
  tarefas: [],
} as unknown as Lead;

function mount(dense: boolean) {
  const customer = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const card = buildCardInput(LEAD, {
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
              <KanbanCard
                card={card}
                lead={LEAD}
                index={0}
                pipelineId="p-1"
                etapas={[]}
                denso={dense}
              />
            </div>
          )}
        </Droppable>
      </DragDropContext>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("Compact × comfortable card (#3461, item 2)", () => {
  it("Comfortable mode shows the conversation and contact", () => {
    const { container } = mount(false);
    expect(container.querySelector('[data-densidade="confortavel"]')).toBeTruthy();
    expect(screen.getByText("Quero saber o preço")).toBeInTheDocument();
    expect(screen.getByTestId("contato-no-card")).toBeInTheDocument();
  });

  it("Compact mode keeps title, value, owner and time in stage", () => {
    const { container } = mount(true);
    const cardLocal = container.querySelector('[data-densidade="compacta"]') as HTMLElement;
    expect(cardLocal).toBeTruthy();
    const header = cardLocal.querySelector("h3");
    expect(header).toHaveTextContent(LEAD.title);
    expect(header).toHaveAttribute("title", LEAD.title);
    expect(within(cardLocal).getByText(/2\.500/)).toBeInTheDocument();
    expect(within(cardLocal).getByText(/Marcos/)).toBeInTheDocument();
    expect(within(cardLocal).getByText(/Negociação/)).toBeInTheDocument();
  });

  it("Compact mode removes conversation and contact from the card — exactly what the PR declares", () => {
    const { container } = mount(true);
    const cardLocal2 = container.querySelector('[data-densidade="compacta"]') as HTMLElement;
    expect(within(cardLocal2).queryByText("Quero saber o preço")).toBeNull();
    expect(within(cardLocal2).queryByTestId("contato-no-card")).toBeNull();
  });

  it("What leaves the compact card remains in the dossier — the decision read in source", () => {
    const root = process.cwd();
    const dossier = readFileSync(join(root, "components/kanban/LeadDossier.tsx"), "utf8");
    expect(dossier).toContain("ConversaNoDossie");
    expect(dossier).toContain("ContatoDoNegocio");
  });
});
