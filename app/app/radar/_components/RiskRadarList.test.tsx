// app/app/radar/_components/RiskRadarList.test.tsx
import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { RiskRadarList, requestWithoutNextStepDestination } from "./RiskRadarList";
import { useAtRiskLeads } from "@/hooks/leads/useAtRiskLeads";

vi.mock("@/hooks/leads/useAtRiskLeads", () => ({ useAtRiskLeads: vi.fn() }));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (chave: string) => chave }));
vi.mock("@/hooks/inbox/useClaimConversation", () => ({
  useClaimConversation: () => ({ mutate: vi.fn(), isPending: false }),
}));

const BASE = {
  items: [],
  counts: { critico: 0, em_risco: 0, em_voo: 0 },
  total: 0,
  sem_proximo_passo: [],
  total_sem_proximo_passo: 0,
  propostas_vencidas_sem_retomada: [],
};

describe("RiskRadarList — expired proposals without follow-up (N3)", () => {
  beforeEach(() => vi.clearAllMocks());

  it("populated list: shows the new section with a proposal link", async () => {
    vi.mocked(useAtRiskLeads).mockReturnValue({
      data: {
        ...BASE,
        propostas_vencidas_sem_retomada: [
          { lead_id: "lead-1", proposal_id: "prop-1", numero: 42, ano: 2026, valid_until: "2026-10-01" },
        ],
      },
      isLoading: false,
    } as never);
    render(<RiskRadarList />);
    expect(await screen.findByTestId("radar-propostas-vencidas")).toBeInTheDocument();
    expect(screen.getByText(/0042\/2026/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /0042\/2026/ })).toHaveAttribute("href", "/app/proposals/prop-1");
  });

  it("empty list: hides the section", async () => {
    vi.mocked(useAtRiskLeads).mockReturnValue({
      data: { ...BASE, sem_proximo_passo: [{ id: "d1", contact_id: "c1", contact_name: "X", aberta_em: "2026-01-01", horas_aberta: 5, origem: "y", conversation_id: null }] },
      isLoading: false,
    } as never);
    render(<RiskRadarList />);
    expect(screen.queryByTestId("radar-propostas-vencidas")).not.toBeInTheDocument();
  });

  it("only an expired proposal (no cold lead or request): does NOT show the empty state", async () => {
    vi.mocked(useAtRiskLeads).mockReturnValue({
      data: {
        ...BASE,
        propostas_vencidas_sem_retomada: [
          { lead_id: "lead-1", proposal_id: "prop-1", numero: null, ano: null, valid_until: null },
        ],
      },
      isLoading: false,
    } as never);
    render(<RiskRadarList />);
    expect(screen.queryByTestId("radar-empty")).not.toBeInTheDocument();
    expect(screen.getByTestId("radar-propostas-vencidas")).toBeInTheDocument();
  });
});

describe("RiskRadarList — request without a clickable next step (#2035 · Part 1)", () => {
  beforeEach(() => vi.clearAllMocks());

  it("item BECOMES A LINK to the current conversation when one exists", async () => {
    vi.mocked(useAtRiskLeads).mockReturnValue({
      data: {
        ...BASE,
        sem_proximo_passo: [
          {
            id: "d1",
            contact_id: "c1",
            contact_name: "Ana",
            aberta_em: "2026-09-01T00:00:00Z",
            horas_aberta: 30,
            origem: "handoff",
            conversation_id: "conv-1",
          },
        ],
      },
      isLoading: false,
    } as never);
    render(<RiskRadarList />);
    expect(await screen.findByTestId("radar-sem-passo-link")).toHaveAttribute(
      "href",
      "/app/inbox?id=conv-1",
    );
  });

  it("without a conversation, the item BECOMES A LINK to the contact record", async () => {
    vi.mocked(useAtRiskLeads).mockReturnValue({
      data: {
        ...BASE,
        sem_proximo_passo: [
          {
            id: "d2",
            contact_id: "c2",
            contact_name: "Bruno",
            aberta_em: "2026-09-01T00:00:00Z",
            horas_aberta: 30,
            origem: "inbound",
            conversation_id: null,
          },
        ],
      },
      isLoading: false,
    } as never);
    render(<RiskRadarList />);
    expect(await screen.findByTestId("radar-sem-passo-link")).toHaveAttribute(
      "href",
      "/app/contacts/c2",
    );
  });

  it("the pure resolver chooses inbox with a conversation, otherwise the contact record", () => {
    expect(requestWithoutNextStepDestination({ contact_id: "c1", conversation_id: "conv-9" })).toBe(
      "/app/inbox?id=conv-9",
    );
    expect(requestWithoutNextStepDestination({ contact_id: "c1", conversation_id: null })).toBe(
      "/app/contacts/c1",
    );
  });
});

describe("#3062 — the item WITHOUT a conversation opens the pipeline board ALREADY showing the deal", () => {
  beforeEach(() => vi.clearAllMocks());

  // A linha do radar chama `useQueryClient` (é ela que invalida a lista ao
  // assumir uma demanda), então precisa de um provider próprio.
  const renderRadar = () =>
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <RiskRadarList />
      </QueryClientProvider>,
    );

  const SEM_CONVERSA = {
    id: "lead-7",
    title: "Orçamento parado",
    contact_id: "c7",
    contact_name: "Ana",
    owner_user_id: null,
    owner_kind: null,
    owner_agent_id: null,
    owner_agent_name: null,
    assignee_kind: null,
    last_activity_at: null,
    hours_since_activity: 72,
    risk: "critico",
    in_flight: false,
    next_followup_at: null,
    conversation_id: null,
    pipeline_id: "p-42",
  };

  it("the link goes to the correct pipeline board with the deal's `?lead=`", async () => {
    // Antes o destino era `/app/pipelines/p-42` puro: abria o quadro certo, mas
    // no card errado — a pessoa tinha de procurar o negócio entre as colunas.
    vi.mocked(useAtRiskLeads).mockReturnValue({
      data: { ...BASE, items: [SEM_CONVERSA], total: 1 },
      isLoading: false,
    } as never);
    renderRadar();
    const linha = await screen.findByTestId("radar-item");
    expect(within(linha).getByRole("link", { name: /Orçamento parado/ })).toHaveAttribute(
      "href",
      "/app/pipelines/p-42?lead=lead-7",
    );
  });

  it("on mobile, without actions the action bar disappears instead of remaining empty", async () => {
    vi.mocked(useAtRiskLeads).mockReturnValue({
      data: { ...BASE, items: [SEM_CONVERSA], total: 1 },
      isLoading: false,
    } as never);
    renderRadar();
    const faixa = (await screen.findByTestId("radar-item")).lastElementChild!;
    expect(faixa.classList.contains("max-md:hidden")).toBe(true);
    expect(faixa.classList.contains("max-md:pb-3")).toBe(false);
  });

  it("on mobile, with \"Assumir\" the action bar moves below the title", async () => {
    vi.mocked(useAtRiskLeads).mockReturnValue({
      data: { ...BASE, items: [{ ...SEM_CONVERSA, conversation_id: "conv-7" }], total: 1 },
      isLoading: false,
    } as never);
    renderRadar();
    const linha = await screen.findByTestId("radar-item");
    const faixa = within(linha).getByTestId("radar-claim").parentElement!;
    expect(faixa).toBe(linha.lastElementChild);
    expect(faixa.classList.contains("max-md:hidden")).toBe(false);
    expect(faixa.classList.contains("max-md:pb-3")).toBe(true);
  });

  it("with a conversation, the destination stays the inbox — `?lead=` does not take over", async () => {
    vi.mocked(useAtRiskLeads).mockReturnValue({
      data: { ...BASE, items: [{ ...SEM_CONVERSA, conversation_id: "conv-7" }], total: 1 },
      isLoading: false,
    } as never);
    renderRadar();
    const linha = await screen.findByTestId("radar-item");
    expect(within(linha).getByRole("link", { name: /Orçamento parado/ })).toHaveAttribute(
      "href",
      "/app/inbox?id=conv-7",
    );
  });
});
