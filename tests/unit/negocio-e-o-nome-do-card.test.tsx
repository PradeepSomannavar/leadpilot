import { DragDropContext, Droppable } from "@hello-pangea/dnd";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { traduzir } from "@/lib/i18n/dicionario";
import { IdiomaProvider } from "@/lib/i18n/IdiomaProvider";
import { buildCardInput } from "@/lib/kanban/card-state";
import type { Stage } from "@/lib/kanban/types";
import type { Lead } from "@/lib/types/leads";
import { KanbanBoard } from "@/components/kanban/KanbanBoard";
import { KanbanCard } from "@/components/kanban/KanbanCard";
import { NewLeadDialog } from "@/components/kanban/NewLeadDialog";

const toastMock = vi.hoisted(() => ({
  success: vi.fn(),
  error: vi.fn(),
  info: vi.fn(),
  warning: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
}));
vi.mock("@/hooks/auth/AuthProvider", () => ({
  useActiveOrg: () => ({ currency: "BRL", country: null, role: "agent", orgId: "org-1" }),
  useAuth: () => ({ user: { id: "usuario-eu" } }),
  usePermission: () => true,
  useUser: () => ({ id: "usuario-eu" }),
}));
vi.mock("sonner", () => ({ toast: toastMock }));
vi.mock("@/components/feedback/ApiErrorToast", () => ({ showApiError: vi.fn() }));
vi.mock("@/hooks/inbox/useAssignableMembers", () => ({ useAssignableMembers: () => ({ data: [] }) }));
vi.mock("@/hooks/kanban/useAssignableAgents", () => ({ useAssignableAgents: () => ({ data: [] }) }));
vi.mock("@/hooks/leads/useAtRiskLeads", () => ({ useAtRiskLeads: () => ({ data: null }) }));
vi.mock("@/hooks/leads/useReactivations", () => ({ useReactivations: () => ({ data: [] }) }));
vi.mock("@/components/kanban/EditLeadDialog", () => ({ EditLeadDialog: () => null }));
vi.mock("@/components/kanban/LoseLeadDialog", () => ({ LoseLeadDialog: () => null }));
vi.mock("@/components/kanban/MoveToOtherPipelineDialog", () => ({
  MoveToOtherPipelineDialog: () => null,
}));
vi.mock("@/hooks/kanban/useUpdateLead", () => ({
  useWinLead: () => ({ mutate: vi.fn(), isPending: false }),
  useEditLead: () => ({ mutate: vi.fn(), isPending: false }),
  useLoseLead: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock("@/lib/api/client", () => ({
  apiClient: {
    get: vi.fn(async () => ({ data: [] })),
    post: vi.fn(async () => ({ data: null })),
    patch: vi.fn(async () => ({ data: null })),
  },
}));

const FUNIL = "11111111-1111-4111-8111-111111111111";
const ETAPA = "22222222-2222-4222-8222-222222222222";

const STAGE: Stage = {
  id: ETAPA,
  organization_id: "org-1",
  pipeline_id: FUNIL,
  name: "New",
  slug: "novo",
  position: 0,
  color: null,
  is_won: false,
  is_lost: false,
  is_archived: false,
  expected_duration_hours: null,
};

const LEAD = {
  id: "l-1",
  title: "Proposta da ACME — renovação anual de contrato",
  value_cents: 250_000,
  currency: "BRL",
  tags: [],
  stage_changed_at: "2026-10-22T12:00:00Z",
  created_at: "2026-10-22T12:00:00Z",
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
  conversa: null,
  tarefas: [],
} as unknown as Lead;

const TEXTOS_DO_CARD = [
  "New deal",
  "Open a deal for a contact in this pipeline.",
  "Deal created",
  "Create deal",
  "Without a contact, this deal won't receive WhatsApp messages or enter automations.",
  "No deals in this pipeline yet.",
  "Deal",
  "Deal actions",
  "Edit deal",
  "Deal updated",
  "Save the deal before attaching files.",
  "Recent deals",
  "No deals.",
] as const;

function cliente() {
  return new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
}

function montarDialogo(idioma: "en" = "en") {
  return render(
    <QueryClientProvider client={cliente()}>
      <IdiomaProvider locale={idioma}>
        <NewLeadDialog open onOpenChange={() => undefined} pipelineId={FUNIL} stages={[STAGE]} leads={[]} />
      </IdiomaProvider>
    </QueryClientProvider>,
  );
}

function montarCard(idioma: "en" = "en") {
  const card = buildCardInput(LEAD, {
    stageName: "Negociação",
    ownerNames: new Map([["u-1", "Marcos"]]),
    coolingIds: new Set<string>(),
    reactivations: new Map(),
    canonicalTags: [],
    now: new Date("2026-10-27T12:00:00Z"),
  });
  return render(
    <QueryClientProvider client={cliente()}>
      <IdiomaProvider locale={idioma}>
        <DragDropContext onDragEnd={() => undefined}>
          <Droppable droppableId="etapa-1" type="LEAD">
            {() => (
              <div>
                <KanbanCard card={card} lead={LEAD} index={0} pipelineId={FUNIL} etapas={[STAGE]} />
              </div>
            )}
          </Droppable>
        </DragDropContext>
      </IdiomaProvider>
    </QueryClientProvider>,
  );
}

function montarQuadroVazio(idioma: "en" = "en") {
  return render(
    <QueryClientProvider client={cliente()}>
      <IdiomaProvider locale={idioma}>
        <KanbanBoard pipelineId={FUNIL} stages={[]} leads={[]} />
      </IdiomaProvider>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  Object.values(toastMock).forEach((f) => f.mockReset());
});

afterEach(() => {
  vi.clearAllMocks();
});

describe("o funil chama o card de NEGÓCIO (#3811)", () => {
  it("o diálogo de criação: título, subtítulo, botão e texto sem contato", () => {
    const { container } = montarDialogo();

    expect(screen.getByRole("dialog", { name: "New deal" })).toBeInTheDocument();
    expect(
      screen.getByText("Open a deal for a contact in this pipeline."),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Create deal" })).toBeInTheDocument();
    expect(
      screen.getByText("Without a contact, this deal won't receive WhatsApp messages or enter automations."),
    ).toBeInTheDocument();

    // O nome ANTIGO e a palavra "pipeline" não aparecem em NENHUM texto da tela.
    expect(container.textContent).not.toMatch(/lead/i);
    expect(container.textContent).not.toMatch(/pipeline/i);
  });


  it("o toast de criação diz 'Negócio criado'", async () => {
    const user = userEvent.setup();
    montarDialogo();

    await user.type(screen.getByLabelText("Title"), "Renovação ACME");
    await user.click(screen.getByRole("button", { name: "Create deal" }));

    await waitFor(() => expect(toastMock.success).toHaveBeenCalledWith("Deal created"));
  });

  it("o card se anuncia como 'Negócio: <título>' e o menu como 'Ações do negócio'", () => {
    const { container } = montarCard();

    const cartao = screen.getByRole("group", { name: /^Deal:/ });
    expect(cartao.getAttribute("aria-label")).toBe(`Deal: ${LEAD.title}`);
    expect(screen.getByRole("button", { name: "Deal actions" })).toBeInTheDocument();
    expect(container.textContent).not.toMatch(/business/i);
  });

  it("o quadro vazio diz 'Nenhum negócio neste funil ainda.'", () => {
    const { container } = montarQuadroVazio();

    expect(screen.getByText("No deals in this pipeline yet.")).toBeInTheDocument();
    expect(container.textContent).not.toMatch(/business/i);
  });

});
