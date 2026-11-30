// app/app/leads/[id]/pagina/pagina-do-negocio.test.tsx
import { render, screen, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { PaginaDoNegocio } from "./_pagina";
import type { Pipeline, Stage } from "@/lib/kanban/types";
import type { Lead } from "@/lib/types/leads";

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (key: string) => key }));
vi.mock("@/hooks/i18n/useLocaleDeData", () => ({ useTagDeIdioma: () => "pt-BR" }));
vi.mock("@/hooks/auth/AuthProvider", () => ({
  useUser: () => ({ id: "u1", is_platform_admin: false, support: false }),
  useActiveOrg: () => ({ role: "manager", currency: "BRL" }),
  useMoedaDaOrgAtiva: () => null,
  usePermission: () => true,
}));
vi.mock("@/hooks/leads/useLeadTimeline", () => ({
  useLeadTimeline: () => ({
    itens: [{ id: "a1", type: "stage_changed" }],
    chegouAoVivo: new Set<string>(),
    isLoading: false,
    isError: false,
    realtimeStatus: "connected",
    seguranca: { divergencias: 0 },
  }),
}));
// The numbers section (#3669) reads related people through react-query; here
// the deal has none, which is the case where the section is not even mounted.
vi.mock("@/hooks/leads/useContatosRelacionados", () => ({
  chaveDosContatosRelacionados: (leadId: string | null) => ["contatos-relacionados", leadId],
  useContatosRelacionados: () => ({ data: { data: [] }, isLoading: false, isError: false }),
}));
vi.mock("@/hooks/inbox/useAssignableMembers", () => ({
  useAssignableMembers: () => ({ data: [{ user_id: "u1", full_name: "Ana" }] }),
}));
// The stage mutation belongs to the board and has its own test (`useMoveCard`); here it
// only needs to exist for the header to be interactive.
vi.mock("@/hooks/kanban/useMoveCard", () => ({
  useMoveCard: () => ({ mutate: vi.fn(), isPending: false }),
}));

vi.mock("@/components/kanban/ContatoDoNegocio", () => ({
  ContatoDoNegocio: () => <div data-peca="contato" />,
}));
vi.mock("@/components/kanban/LeadFieldsForm", () => ({
  LeadFieldsForm: () => <div data-peca="campos" />,
}));
vi.mock("@/components/kanban/RevisaoDoDocumento", () => ({ RevisaoDoDocumento: () => null }));
vi.mock("@/components/kanban/TarefasDoNegocio", () => ({
  TarefasDoNegocio: () => <div data-peca="tarefas" />,
}));
vi.mock("@/components/kanban/PropostasDoNegocio", () => ({
  PropostasDoNegocio: () => <div data-peca="propostas" />,
}));
vi.mock("@/components/kanban/ConversaNoDossie", () => ({ ConversaNoDossie: () => null }));
vi.mock("@/components/kanban/ScoreSlot", () => ({ ScoreSlot: () => null }));
vi.mock("@/components/kanban/OwnerBadge", () => ({ OwnerBadge: () => null }));
vi.mock("@/components/kanban/LeadTimeline", () => ({
  LeadTimeline: () => <ul data-peca="linha-do-tempo" />,
}));

const LEAD = {
  id: "lead-1",
  organization_id: "org-1",
  pipeline_id: "funil-1",
  stage_id: "etapa-1",
  contact_id: "contato-1",
  title: "Viagem Rio",
  description: "Duas passagens, ida e volta.",
  status: "open",
  lost_reason: null,
  position_in_stage: 1000,
  value_cents: 250000,
  currency: "BRL",
  owner_kind: null,
  owner_user_id: null,
  owner_agent_id: null,
  owner_agent: null,
  score: null,
  conversa: null,
  updated_at: "2026-11-08T12:00:00.000Z",
} as unknown as Lead;

const STAGES = [
  { id: "etapa-1", name: "New" },
  { id: "etapa-2", name: "Negociação" },
] as unknown as Stage[];

const PIPELINE = { id: "funil-1", settings: {} } as unknown as Pipeline;

function renderPage() {
  // The data layer (react-query) is required by the dialogs the page mounts
  // closed — loss reason and required fields.
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <PaginaDoNegocio
        lead={LEAD}
        pipeline={PIPELINE}
        etapas={STAGES}
        voltarHref="/app/pipelines/funil-1?tag=quente"
      />
    </QueryClientProvider>,
  );
}

/** Class tokens, to avoid confusing `grid-cols-2` with `lg:grid-cols-2`. */
function layoutClasses(): string[] {
  return screen.getByTestId("negocio-colunas").className.split(/\s+/).filter(Boolean);
}

describe("the deal page (#4151)", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("⭐ the deal is the page title, and the header shows the stage", () => {
    renderPage();

    expect(screen.getByRole("heading", { level: 1, name: "Viagem Rio" })).toBeInTheDocument();
    // The dossier's stage selector, mounted with pipeline stages: "change
    // stage" works on the page through the SAME panel block.
    expect(screen.getByTestId("dossie-etapa")).toBeInTheDocument();
  });

  it("⭐ mounts the deal sections — contact, fields, tasks and timeline", () => {
    renderPage();

    for (const element of ["contato", "campos", "tarefas", "linha-do-tempo", "propostas"]) {
      expect(document.querySelector(`[data-peca="${element}"]`), `falta a peça ${element}`).not.toBeNull();
    }
  });

  it("⭐ back points to the board WITH the filter, and the page has no expand action", () => {
    renderPage();

    const back = screen.getByTestId("negocio-voltar");
    expect(back).toHaveAttribute("href", "/app/pipelines/funil-1?tag=quente");
    expect(back).toHaveTextContent("Back");
    // Expand belongs to the PANEL; on a full page, the button would have no destination.
    expect(screen.queryByTestId("dossie-expandir")).toBeNull();
  });

  it("⭐ starts with ONE column and becomes two only on desktop", () => {
    renderPage();

    const classes = layoutClasses();
    // One column by default — today's behavior, preserved on narrow
    // screens (guaranteed by `grid-cols-1`, not by the content happening to fit).
    expect(classes).toContain("grid-cols-1");
    for (const twoColumns of ["grid-cols-2", "sm:grid-cols-2", "md:grid-cols-2"]) {
      expect(classes, `duas colunas em tela estreita por ${twoColumns}`).not.toContain(twoColumns);
    }
    // Two, starting at the large breakpoint.
    expect(classes).toContain("lg:grid-cols-2");
  });

  it("data and description on the left; tasks and timeline on the right", () => {
    renderPage();

    const columns = screen.getByTestId("negocio-colunas");
    const left = columns.children[0] as HTMLElement;
    const right = columns.children[1] as HTMLElement;

    expect(within(left).getByText("Contact")).toBeInTheDocument();
    expect(within(left).getByText("Deal details")).toBeInTheDocument();
    expect(within(left).queryByText("Timeline")).toBeNull();
    expect(within(right).queryByText("Deal details")).toBeNull();
    // Tasks and proposals have their own blocks (replaced here with
    // markers); the timeline has the section title.
    expect(right.querySelector('[data-peca="tarefas"]')).not.toBeNull();
    expect(within(right).getByText("Timeline")).toBeInTheDocument();
  });
});
