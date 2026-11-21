import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { CRMSidePanel } from "@/components/inbox/CRMSidePanel";

function renderPainel() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(
    <QueryClientProvider client={client}>
      <CRMSidePanel conversation={conversation} />
    </QueryClientProvider>,
  );
  return { ...view, mudarConversa: (next: React.ComponentProps<typeof CRMSidePanel>["conversation"]) => view.rerender(
    <QueryClientProvider client={client}><CRMSidePanel conversation={next} /></QueryClientProvider>,
  ) };
}

const CONTACT = "c0000000-0000-4000-8000-000000000001";

const conversation = {
  id: "cv-1",
  organization_id: "org-1",
  contact_id: CONTACT,
  tags: [],
  // `contacts`, PLURAL — é como o painel deriva o contactId (linha 134). Com
  // `contact` o efeito nunca dispara e as seções ficam no esqueleto para sempre.
  contacts: { id: CONTACT, display_name: "Fulana", name: null, phone_number: "5511999", tags: [] },
} as unknown as React.ComponentProps<typeof CRMSidePanel>["conversation"];

const RESPOSTA = {
  leads: [
    {
      id: "l-1",
      title: "Negócio existente",
      status: "open",
      value_cents: 10_000,
      currency: "BRL",
      updated_at: "2026-08-01T00:00:00Z",
    },
  ],
  orders: [],
  activities: [],
  demandas: [
    {
      id: "d-1",
      aberta_em: new Date(Date.now() - 5 * 3_600_000).toISOString(),
      origem: "inbound",
      estado: "aberta",
      proximo_passo: null,
      proximo_passo_em: null,
      prazo_em: null,
    },
    {
      id: "d-2",
      aberta_em: new Date(Date.now() - 2 * 3_600_000).toISOString(),
      origem: "handoff",
      estado: "em_atendimento",
      proximo_passo: "Ligar amanhã de manhã",
      proximo_passo_em: "2026-08-08T12:00:00Z",
      prazo_em: null,
    },
  ],
};

const get = vi.fn();
const patch = vi.fn();
vi.mock("@/lib/api/client", () => ({
  apiClient: {
    get: (...args: unknown[]) => get(...args),
    post: vi.fn(),
    patch: (...args: unknown[]) => patch(...args),
  },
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

beforeEach(() => {
  get.mockReset();
  patch.mockReset();
  patch.mockResolvedValue({ data: { id: "d-1" } });
});

describe("painel do inbox — demandas abertas", () => {
  it("distingue a demanda SEM próximo passo da que tem", async () => {
    get.mockResolvedValue({ data: RESPOSTA });
    renderPainel();

    await waitFor(() => expect(screen.getByTestId("inbox-demandas")).toBeTruthy());

    // Guarda de vacuidade: as duas precisam estar na tela, senão "distingue"
    // passaria por só uma existir.
    const sem = await screen.findAllByTestId("demanda-sem-proximo-passo");
    const com = screen.getAllByTestId("demanda-com-proximo-passo");
    expect(sem.length).toBe(1);
    expect(com.length).toBe(1);
  });

  it("a ausência do próximo passo é dita por ESCRITO, não só por cor", async () => {
    get.mockResolvedValue({ data: RESPOSTA });
    renderPainel();

    const sem = await screen.findByTestId("demanda-sem-proximo-passo");
    expect(sem.textContent).toMatch(/No next step set/i);
    // E a que TEM mostra qual é — listar sem dizer o que foi combinado obrigaria
    // o atendente a abrir outra tela para descobrir.
    const com = await screen.findByTestId("demanda-com-proximo-passo");
    expect(com.textContent).toMatch(/ligar amanhã de manhã/i);
  });

  it("leitura que FALHA não vira 'nenhuma demanda aberta'", async () => {
    get.mockRejectedValue(new Error("500"));
    renderPainel();

    const secao = await screen.findByTestId("inbox-demandas");
    await waitFor(() => expect(secao.textContent).toMatch(/Couldn't read this data\./i));
    // A afirmação sobre o negócio não pode ser feita em cima de um erro de
    // leitura — é o defeito que a rota `crm-summary` inteira veio curar.
    expect(secao.textContent).not.toMatch(/No open cases/i);
  });

  it("contato SEM demanda aberta diz isso — e não some da tela", async () => {
    get.mockResolvedValue({ data: { ...RESPOSTA, demandas: [] } });
    renderPainel();

    const secao = await screen.findByTestId("inbox-demandas");
    await waitFor(() => expect(secao.textContent).toMatch(/No open cases/i));
    // Some da tela seria pior que dizer: o atendente não distinguiria "não tem"
    // de "esta versão não mostra".
    expect(screen.queryByTestId("demanda-sem-proximo-passo")).toBeNull();
  });

  it("a demanda SEM próximo passo oferece a saída; a que TEM, não", async () => {
    get.mockResolvedValue({ data: RESPOSTA });
    renderPainel();
    const sem = await screen.findByTestId("demanda-sem-proximo-passo");
    const com = screen.getByTestId("demanda-com-proximo-passo");
    expect(sem.querySelector('[data-testid="marcar-proximo-passo"]')).toBeTruthy();
    expect(com.querySelector('[data-testid="marcar-proximo-passo"]')).toBeNull();
  });

  it("marcar o próximo passo GRAVA e relê do servidor", async () => {
    get.mockResolvedValue({ data: RESPOSTA });
    renderPainel();
    const sem = await screen.findByTestId("demanda-sem-proximo-passo");

    await userEvent.click(sem.querySelector('[data-testid="marcar-proximo-passo"]')!);
    const campo = await screen.findByTestId("campo-proximo-passo");
    await userEvent.type(campo, "Enviar a segunda via do boleto");
    const chamadasAntes = get.mock.calls.length;
    await userEvent.click(screen.getByTestId("salvar-proximo-passo"));

    await waitFor(() => expect(patch).toHaveBeenCalledTimes(1));
    const [rota, corpo] = patch.mock.calls[0] as [string, Record<string, unknown>];
    expect(rota).toBe("/api/v1/demandas/d-1");
    expect(corpo.proximo_passo).toBe("Enviar a segunda via do boleto");
    // RELÊ do servidor em vez de apagar da lista no cliente: escrita que só
    // some da tela é o defeito que este painel inteiro existe para não repetir.
    await waitFor(() => expect(get.mock.calls.length).toBeGreaterThan(chamadasAntes));
  });

  it("falha ao salvar NÃO fecha o campo — o texto não pode evaporar", async () => {
    get.mockResolvedValue({ data: RESPOSTA });
    patch.mockRejectedValueOnce(new Error("500"));
    renderPainel();
    const sem = await screen.findByTestId("demanda-sem-proximo-passo");
    await userEvent.click(sem.querySelector('[data-testid="marcar-proximo-passo"]')!);
    await userEvent.type(await screen.findByTestId("campo-proximo-passo"), "Ligar amanhã");
    await userEvent.click(screen.getByTestId("salvar-proximo-passo"));

    await waitFor(() => expect(patch).toHaveBeenCalled());
    // Fechar devolveria a tela ao estado de sucesso com nada gravado.
    const campo = (await screen.findByTestId("campo-proximo-passo")) as HTMLInputElement;
    expect(campo.value).toBe("Ligar amanhã");
  });

  it("a demanda vem ANTES do negócio — a unidade é ela (cap. 5)", async () => {
    get.mockResolvedValue({ data: RESPOSTA });
    renderPainel();

    const secao = await screen.findByTestId("inbox-demandas");
    const leads = screen.getByText("Recent deals");
    // `compareDocumentPosition` mede a ordem no documento, não a aparência —
    // medida por ferramenta, nunca a olho.
    const posicao = secao.compareDocumentPosition(leads);
    expect(posicao & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

// A seção de tarefas do painel (#4630) aparece em toda conversa com contato e tem
// testes próprios (tarefa-da-demanda-no-inbox, tarefas-da-demanda-no-painel).
vi.mock("@/components/inbox/TarefasDaDemanda", () => ({ TarefasDaDemanda: () => null }));
vi.mock("@/hooks/auth/AuthProvider", () => ({ useAuth: () => ({ user: { support: null } }) }));


describe("desfecho — rascunho atravessa somente lacuna transitória do mesmo contexto", () => {
  const resposta = (revision: number) => ({ ...RESPOSTA, demandas: [{ ...RESPOSTA.demandas[0], revision }] });
  it("null→mesma conversa conserva escolha e revisão observada; conflito não renova CAS", async () => {
    get.mockResolvedValue({ data: resposta(1) });
    const view = renderPainel();
    await userEvent.click(await screen.findByRole("button", { name: "Close case" }));
    await userEvent.selectOptions(screen.getByLabelText("Case outcome"), "perdida");
    view.mudarConversa(null);
    expect(screen.queryByLabelText("Case outcome")).toBeNull();
    get.mockResolvedValue({ data: resposta(2) });
    view.mudarConversa({ ...conversation!, service_revision: 2 });
    expect((await screen.findByLabelText("Case outcome") as HTMLSelectElement).value).toBe("perdida");
    patch.mockRejectedValueOnce(new Error("409 service_stale"));
    await userEvent.click(screen.getByRole("button", { name: "Confirm outcome" }));
    await waitFor(() => expect(patch).toHaveBeenCalledWith("/api/v1/demandas/d-1", { action: "encerrar", desfecho: "perdida", expected_revision: 1 }));
    expect((screen.getByLabelText("Case outcome") as HTMLSelectElement).value).toBe("perdida");
    const { toast } = await import("sonner");
    expect(toast.error).toHaveBeenCalledWith("We couldn't close it. Cancel this edit and open it again to review the outcome.");
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await userEvent.click(screen.getByRole("button", { name: "Close case" }));
    await userEvent.click(screen.getByRole("button", { name: "Confirm outcome" }));
    await waitFor(() => expect(patch).toHaveBeenLastCalledWith("/api/v1/demandas/d-1", { action: "encerrar", desfecho: "resolvida", expected_revision: 2 }));
  });
  it.each(["conversa", "contato"])("troca real de %s descarta rascunho, sem exibir nem reutilizar", async (kind) => {
    get.mockResolvedValue({ data: resposta(1) });
    const view = renderPainel();
    await userEvent.click(await screen.findByRole("button", { name: "Close case" }));
    await userEvent.selectOptions(screen.getByLabelText("Case outcome"), "perdida");
    view.mudarConversa(null);
    view.mudarConversa(kind === "conversa" ? { ...conversation!, id: "cv-2" } : { ...conversation!, contact_id: "outro", contacts: { ...conversation!.contacts!, id: "outro" } });
    await screen.findByRole("button", { name: "Close case" });
    expect(screen.queryByLabelText("Case outcome")).toBeNull();
    view.mudarConversa(conversation);
    await screen.findByRole("button", { name: "Close case" });
    expect(screen.queryByLabelText("Case outcome")).toBeNull();
    expect(patch).not.toHaveBeenCalled();
  });
});

it("mostra enriquecimento do contato e esconde ao trocar para outra conversa", async () => {
  get.mockResolvedValue({ data: { ...RESPOSTA, enrichment: { name: "Empresa enriquecida", category: "Clínica", address: "Rua Exemplo", website: "https://example.com", maps_url: "javascript:alert(1)", rating: 4.9, reviews: 123, emails: ["comercial@example.com"], socials: ["https://instagram.com/exemplo", "javascript:alert(1)"], collected_at: "2026-09-16T12:00:00Z" } } });
  const view = renderPainel();
  expect(await screen.findByText("Empresa enriquecida")).toBeTruthy();
  expect(screen.getByRole("link", { name: "example.com" }).getAttribute("href")).toBe("https://example.com/");
  expect(screen.queryByRole("link", { name: "View on Google Maps" })).toBeNull();
  expect(screen.getByText("comercial@example.com")).toBeTruthy();
  view.mudarConversa({ ...conversation!, contacts: { ...conversation!.contacts!, is_anonymized: true } });
  expect(screen.queryByText("Empresa enriquecida")).toBeNull();
  get.mockImplementation(() => new Promise(() => {}));
  view.mudarConversa({ ...conversation!, id: "cv-2", contacts: { ...conversation!.contacts!, id: "contact-2" } });
  expect(screen.queryByText("Empresa enriquecida")).toBeNull();
});
