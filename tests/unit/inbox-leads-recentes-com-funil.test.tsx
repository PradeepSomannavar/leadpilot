import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { CRMSidePanel } from "@/components/inbox/CRMSidePanel";

const CONTACT = "c0000000-0000-4000-8000-000000000001";

const conversation = {
  id: "cv-1",
  organization_id: "org-1",
  contact_id: CONTACT,
  tags: [],
  contacts: { id: CONTACT, display_name: "Fulana", name: null, phone_number: "5511999", tags: [] },
} as unknown as React.ComponentProps<typeof CRMSidePanel>["conversation"];

function leadRow(id: string, funil: string, etapa: string, status: string) {
  return {
    id, title: "Felipe", status, value_cents: null, currency: null,
    updated_at: "2026-09-15T12:00:00Z", pipeline_id: `p-${id}`, custom_fields: {}, field_defs: [],
    funil_nome: funil, etapa_nome: etapa,
  };
}

const get = vi.fn();
vi.mock("@/lib/api/client", () => ({
  apiClient: { get: (...args: unknown[]) => get(...args), post: vi.fn(), patch: vi.fn() },
}));
vi.mock("@/hooks/pipelines/useDefaultPipeline", () => ({
  useDefaultPipeline: () => ({ data: null, isError: false }),
}));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock("@/hooks/inbox/useConversationTags", () => ({
  useUpdateConversationTags: () => ({ mutate: vi.fn(), isPending: false }),
  useConversationTagVocabulary: () => ({ data: [] }),
}));
vi.mock("@/hooks/contacts/useContactTagVocabulary", () => ({
  useContactTagVocabulary: () => ({ data: [] }),
}));
vi.mock("@/hooks/contacts/useUpdateContact", () => ({
  useUpdateContact: () => ({ mutate: vi.fn(), isPending: false }),
}));
// A seção de tarefas do painel (#4630) aparece em toda conversa com contato e tem
// testes próprios (tarefa-da-demanda-no-inbox, tarefas-da-demanda-no-painel).
vi.mock("@/components/inbox/TarefasDaDemanda", () => ({ TarefasDaDemanda: () => null }));
vi.mock("@/hooks/auth/AuthProvider", () => ({ useAuth: () => ({ user: { support: null } }) }));

function renderPainel() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <CRMSidePanel conversation={conversation} />
    </QueryClientProvider>,
  );
}

function resposta(leads: unknown[]) {
  return { data: { leads, orders: [], activities: [], demandas: [], fatos: [], historico: [] } };
}

beforeEach(() => get.mockReset());

describe("painel do inbox — leads recentes dizem funil, etapa e status traduzido", () => {
  it("dois leads de mesmo título mostram funis diferentes, e 'Aberto' no lugar de 'open'", async () => {
    get.mockResolvedValue(resposta([
      leadRow("l-1", "GMN Advogados", "New", "open"),
      leadRow("l-2", "Default", "Qualificação", "won"),
    ]));
    renderPainel();

    const um = await screen.findByTestId("inbox-lead-l-1");
    const dois = screen.getByTestId("inbox-lead-l-2");
    expect(um.textContent).toContain("GMN Advogados · New");
    expect(um.textContent).toContain("Open");
    expect(dois.textContent).toContain("Default · Qualificação");
    expect(dois.textContent).toContain("Won");
    expect(`${um.textContent}${dois.textContent}`).not.toMatch(/\b(open|won)\b/);
  });

  it("nome longo de funil não engole a etapa: duas linhas e o inteiro no title", async () => {
    const longo = "Funil de Vendas Consultivas B2B";
    get.mockResolvedValue(resposta([
      leadRow("l-1", longo, "Sent proposal", "open"),
      leadRow("l-2", longo, "New", "open"),
    ]));
    renderPainel();

    const linha = (await screen.findByTestId("inbox-lead-l-1")).querySelector<HTMLElement>(
      "[title]",
    );
    expect(linha?.title).toBe(`${longo} · Sent proposal`);
    expect(linha?.className).toContain("line-clamp-2");
    expect(linha?.className).not.toContain("truncate");
  });

  it("clínica com o vocabulário que a coluna herda do e-commerce lê 'Ganho', não 'Pago'", async () => {
    const herdado = { lead: "Client", deal: "Pedido", won: "Pago", lost: "Canceled" };
    get.mockResolvedValue(resposta([
      { ...leadRow("l-1", "Clínica", "Consulta marcada", "won"), vocabulario: herdado, vocabulary: herdado },
      { ...leadRow("l-2", "Clínica", "Didn't show up", "lost"), vocabulario: herdado, vocabulary: herdado },
    ]));
    renderPainel();

    const um = await screen.findByTestId("inbox-lead-l-1");
    const dois = screen.getByTestId("inbox-lead-l-2");
    expect(um.textContent).toContain("Won");
    expect(dois.textContent).toContain("Lost");
    expect(`${um.textContent}${dois.textContent}`).not.toMatch(/Pago|Cancelado/);
  });

  it("com um lead só, a linha também diz funil, etapa e status traduzido", async () => {
    get.mockResolvedValue(resposta([leadRow("l-1", "GMN Advogados", "New", "lost")]));
    renderPainel();

    const linha = await screen.findByTestId("inbox-lead-unico");
    expect(linha.textContent).toContain("GMN Advogados · New");
    expect(linha.textContent).toContain("Lost");
    expect(linha.textContent).not.toMatch(/\blost\b/);
  });
});
