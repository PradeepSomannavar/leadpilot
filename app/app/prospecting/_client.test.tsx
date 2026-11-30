import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import userEvent from "@testing-library/user-event";

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ apiClient: api }));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (text: string) => text }));

import { ProspectingClient } from "./_client";
import { ApiError } from "@/lib/api/types";

const COMPLETA = "11111111-1111-4111-8111-111111111111";
const PARCIAL = "11111111-1111-4111-8111-111111111112";
const AGENT = "55555555-5555-4555-8555-555555555555";
const CHANNEL = "22222222-2222-4222-8222-222222222222";
const PIPE = "33333333-3333-4333-8333-333333333333";
const STAGE = "44444444-4444-4444-8444-444444444444";
const QUALIFIED = "44444444-4444-4444-8444-444444444445";

const CONFIG = {
  agent_id: AGENT,
  channel_session_id: CHANNEL,
  pipeline_id: PIPE,
  stage_id: STAGE,
  qualified_stage_id: QUALIFIED,
  instruction: "Oferecer uma avaliação comercial.",
  qualification: "Confirmou a necessidade e quer conversar.",
  daily_limit: 10,
  interval_minutes: 15,
  legal_basis_ref: "Avaliação real registrada pelo operador",
  ofertas: ["site"],
  funnel_entry: "on_send",
};

const SITE_OK = {
  ver: 1,
  classe: "site-ok",
  problemas: [],
  checklist: { tem: ["tel"], falta: [] },
  final_url: "https://saudavel.test/",
  http_status: 200,
  tempo_ms: 300,
  conteudo_resumo: null,
  pagespeed: null,
  verificado_em: "2026-10-10T12:00:00.000Z",
  provisorio: false,
  tentativas: 0,
};

const PROVISORIO_VELHO = {
  ...SITE_OK,
  classe: "fora-do-ar",
  problemas: ["fora-do-ar"],
  final_url: null,
  http_status: null,
  // Muito antes do intervalo mínimo: elegível para nova rodada.
  verificado_em: "2020-01-01T00:00:00.000Z",
  provisorio: true,
  tentativas: 1,
};

function empresa(name: string, website: string | null, site: unknown) {
  return {
    name,
    phone: "+5511999990000",
    website,
    category: "Services",
    address: "Rua X",
    maps_url: null,
    rating: 4.8,
    reviews: 120,
    emails: [],
    socials: [],
    site,
  };
}

function candidato(id: string, campaignId: string, data: unknown, selected?: boolean) {
  return {
    id,
    campaign_id: campaignId,
    data,
    // A linha como o GET devolve: `status` e `attempted_at` são o que decide
    // "ainda não abordada" (issue #4360).
    status: "new",
    attempted_at: null,
    progress: "new",
    message_status: null,
    error: null,
    conversation_id: null,
    ...(selected === undefined ? {} : { selected }),
  };
}

const BUSCA_NOVA = { niche: "x", location: "y", avaliar_site: true, gerar_previa: true };

function fixture() {
  return {
    configured: true,
    campaigns: [
      {
        id: COMPLETA,
        // Busca nova: o formulário grava as duas chaves do preparo (`opcoesDoPreparo`).
        search: BUSCA_NOVA,
        name: "Clínicas de estética",
        status: "draft",
        search_status: "succeeded",
        error: null,
        config: CONFIG,
        result_count: 5,
        skipped_count: 0,
        cost_usd: "0.10",
        next_send_at: "2026-10-10T00:00:00Z",
      },
      {
        id: PARCIAL,
        search: BUSCA_NOVA,
        name: "Imobiliária parcial",
        status: "draft",
        search_status: "succeeded",
        error: null,
        // Config salva pelo meio: instrução e qualificação, SEM agente — a tela
        // não pode tratar isto como campanha configurada.
        config: {
          instruction: "Oferecer uma avaliação comercial.",
          qualification: "Confirmou a necessidade e quer conversar.",
        },
        result_count: 1,
        skipped_count: 0,
        cost_usd: "0.10",
        next_send_at: "2026-10-10T00:00:00Z",
      },
    ],
    candidates: [
      candidato("c1", COMPLETA, empresa("Sem auditoria ainda", "https://a.test/", null)),
      candidato("c2", COMPLETA, empresa("Sem site nenhum", null, null)),
      candidato("c3", COMPLETA, empresa("Com site saudável", "https://saudavel.test/", SITE_OK)),
      candidato(
        "c4",
        COMPLETA,
        empresa("Provisório vencido", "https://b.test/", PROVISORIO_VELHO),
      ),
      candidato("c5", COMPLETA, empresa("Desmarcada", "https://e.test/", null), false),
      candidato("c6", PARCIAL, empresa("Da campanha parcial", "https://f.test/", null)),
    ],
    agents: [{ id: AGENT, name: "Agente existente" }],
    personalizacao: {
      vendedor_nome: "",
      vendedor_apresentacao: "",
      vendedor_diferencial: "",
      vocabulario: {},
    },
    channels: [{ id: CHANNEL, display_name: "Comercial", phone_number: null, status: "WORKING" }],
    stages: [
      { id: STAGE, name: "Novos", pipeline_id: PIPE, pipeline_name: "Comercial" },
      { id: QUALIFIED, name: "Qualified", pipeline_id: PIPE, pipeline_name: "Comercial" },
    ],
  };
}

function openPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <ProspectingClient />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  api.get.mockImplementation(async () => ({ data: fixture() }));
  api.post.mockResolvedValue({ data: {} });
  api.patch.mockResolvedValue({ data: {} });
});
afterEach(cleanup);

describe("A4: verification count and derived no-website state", () => {
  it("counts only entries requiring network access and does not leave no-website entries as 'A verificar'", async () => {
    openPage();
    const botao = await screen.findByRole("button", { name: /Check now/ });
    // c1 (site na web, sem veredito) + c4 (provisório já elegível). c2 é derivado
    // sem-site; c3 é definitivo; c5 está desmarcado.
    expect(botao).toHaveTextContent("Check now (2)");

    const semSite = screen.getByRole("row", { name: /Sem site nenhum/ });
    expect(within(semSite).queryByText("To check")).toBeNull();
    expect(within(semSite).getByRole("button", { name: "View details" })).toBeVisible();
  });
});

describe("Completar fichas: the button beside Verificar agora", () => {
  it("calls the campaign action and shows how many records were completed", async () => {
    api.post.mockResolvedValueOnce({
      data: { completadas: 2, ja_completas: 0, sem_links: 0, faltam: 0 },
    });
    openPage();
    fireEvent.click(await screen.findByRole("button", { name: "Complete records" }));
    await waitFor(() =>
      expect(api.post).toHaveBeenCalledWith("/api/v1/prospecting", {
        action: "completar_fichas",
        id: COMPLETA,
      }),
    );
    expect(await screen.findByText("Records completed: 2.")).toBeVisible();
    expect(screen.queryByText(/Clique de novo/)).toBeNull();
  });

  it("with records remaining, asks the user to click again", async () => {
    api.post.mockResolvedValueOnce({
      data: { completadas: 100, ja_completas: 0, sem_links: 0, faltam: 5 },
    });
    openPage();
    fireEvent.click(await screen.findByRole("button", { name: "Complete records" }));
    expect(
      await screen.findByText("Records completed: 100. Click again to continue."),
    ).toBeVisible();
  });
});

describe("A2: preview warning and campaign switching", () => {
  it("preview failure stays in the window instead of becoming a general page warning", async () => {
    api.post.mockRejectedValueOnce(new Error("A IA demorou demais."));
    openPage();
    const linha = await screen.findByRole("row", { name: /Com site saudável/ });
    fireEvent.click(within(linha).getByRole("button", { name: "View details" }));
    const modal = await screen.findByRole("dialog");
    fireEvent.click(within(modal).getByRole("button", { name: "Outreach preview" }));
    const alerta = await within(modal).findByRole("alert");
    expect(alerta).toHaveTextContent("A IA demorou demais.");
    // Um único alerta: o da janela. Nada sobe para o aviso geral.
    expect(screen.getAllByRole("alert")).toHaveLength(1);
  });

  it("switching campaigns clears the general warning", async () => {
    api.post.mockRejectedValue(new Error("Falha ao marcar a fila."));
    openPage();
    fireEvent.click(await screen.findByRole("button", { name: "Check all" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Falha ao marcar a fila.");
    fireEvent.click(screen.getByRole("button", { name: /Imobiliária parcial/ }));
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  });
});

describe("A3: configuration panel by draft state", () => {
  it("partial configuration (no agent) shows the panel and leaves the form unlocked", async () => {
    openPage();
    fireEvent.click(await screen.findByRole("button", { name: /Imobiliária parcial/ }));
    expect(await screen.findByRole("button", { name: "Configure via conversation" })).toBeVisible();
    fireEvent.click(
      screen.getByRole("button", { name: "Use an existing agent / configure manually" }),
    );
    expect(screen.getByLabelText("What the AI should offer and how to start")).toBeEnabled();
  });

  it("complete configuration stays locked without 'Configurar por conversa'", async () => {
    openPage();
    expect(await screen.findByLabelText("AI agent")).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Configure via conversation" })).toBeNull();
  });
});

const TEXTO_LONGO =
  "Olá! Vi que a clínica tem nota alta no Google e queria entender como vocês recebem novos pacientes hoje. " +
  "Posso te mostrar em dois minutos como outras clínicas da região organizaram o atendimento no WhatsApp?";

const PREVIA_VALIDA = {
  texto: TEXTO_LONGO,
  baseada_em: `site-ok@${SITE_OK.verificado_em}`,
  gerada_em: "2026-10-16T10:00:00.000Z",
  agente_id: AGENT,
};

function estado(candidates: unknown[]) {
  return { ...fixture(), candidates };
}

describe("H: automatic preparation in the list", () => {
  it("shows a preview EXCERPT (140 characters) with the full text in title", async () => {
    api.get.mockImplementation(async () => ({
      data: estado([
        candidato("p1", COMPLETA, {
          ...empresa("Com prévia pronta", "https://saudavel.test/", SITE_OK),
          previa: PREVIA_VALIDA,
        }),
      ]),
    }));
    openPage();
    const linha = await screen.findByRole("row", { name: /Com prévia pronta/ });
    const trecho = within(linha).getByTitle(TEXTO_LONGO);
    expect(trecho).toHaveTextContent(`${TEXTO_LONGO.slice(0, 140).trimEnd()}…`);
    expect(trecho.textContent!.length).toBeLessThan(TEXTO_LONGO.length);
    expect(within(linha).queryByText("Generating preview…")).toBeNull();
  });

  it("'Gerando prévia…' when the campaign has an agent and a final verdict but no preview", async () => {
    api.get.mockImplementation(async () => ({
      data: estado([
        candidato("g1", COMPLETA, empresa("Esperando prévia", "https://saudavel.test/", SITE_OK)),
        candidato("g2", COMPLETA, empresa("Sem site esperando", null, null)),
        // Ainda sem veredito: a espera é pela VERIFICAÇÃO, não se promete prévia.
        candidato("g3", COMPLETA, empresa("Esperando verificação", "https://a.test/", null)),
      ]),
    }));
    openPage();
    const g1 = await screen.findByRole("row", { name: /Esperando prévia/ });
    expect(within(g1).getByText("Generating preview…")).toBeVisible();
    const g2 = screen.getByRole("row", { name: /Sem site esperando/ });
    expect(within(g2).getByText("Generating preview…")).toBeVisible();
    const g3 = screen.getByRole("row", { name: /Esperando verificação/ });
    expect(within(g3).queryByText("Generating preview…")).toBeNull();
  });

  it("campaign without an agent: 'Prévia: escolha o agente na etapa 2', never 'Gerando prévia…'", async () => {
    openPage();
    fireEvent.click(await screen.findByRole("button", { name: /Imobiliária parcial/ }));
    const linha = await screen.findByRole("row", { name: /Da campanha parcial/ });
    expect(within(linha).getByText("Preview: choose the agent in step 2")).toBeVisible();
    expect(within(linha).queryByText("Generating preview…")).toBeNull();
  });

  it("campaign without an agent BUT with an organization default agent: 'Gerando prévia…', not 'escolha o agente'", async () => {
    api.get.mockImplementation(async () => ({
      data: {
        ...estado([candidato("pp", PARCIAL, empresa("Parcial com veredito", "https://saudavel.test/", SITE_OK))]),
        previa_padrao: true,
      },
    }));
    openPage();
    fireEvent.click(await screen.findByRole("button", { name: /Imobiliária parcial/ }));
    const linha = await screen.findByRole("row", { name: /Parcial com veredito/ });
    expect(within(linha).queryByText("Preview: choose the agent in step 2")).toBeNull();
    expect(within(linha).getByText("Generating preview…")).toBeVisible();
  });

  it("'Gerar a prévia' switch disabled in search: the row explains and never promises 'Gerando prévia…'", async () => {
    api.get.mockImplementation(async () => {
      const base = fixture();
      return {
        data: {
          ...base,
          campaigns: base.campaigns.map((c) =>
            c.id === COMPLETA ? { ...c, search: { niche: "x", location: "y", gerar_previa: false } } : c,
          ),
          candidates: [candidato("i1", COMPLETA, empresa("Sem prévia por escolha", "https://saudavel.test/", SITE_OK))],
        },
      };
    });
    openPage();
    const linha = await screen.findByRole("row", { name: /Sem prévia por escolha/ });
    expect(
      within(linha).getByText("Preview off for this search: the agent writes the message at send time."),
    ).toBeVisible();
    expect(within(linha).queryByText("Generating preview…")).toBeNull();
    // E o contador de prévias some: não há prévia a esperar.
    expect(screen.queryByText(/Previews:/)).toBeNull();
  });

  it("legacy campaign (no preparation keys): preview starts disabled and the website remains verified (doc 163, B)", async () => {
    api.get.mockImplementation(async () => {
      const base = fixture();
      return {
        data: {
          ...base,
          campaigns: base.campaigns.map((c) =>
            c.id === COMPLETA ? { ...c, search: { niche: "x", location: "y" } } : c,
          ),
          candidates: [candidato("i1", COMPLETA, empresa("Campanha de antes", "https://saudavel.test/", SITE_OK))],
        },
      };
    });
    openPage();
    const linha = await screen.findByRole("row", { name: /Campanha de antes/ });
    expect(
      within(linha).getByText("Preview off for this search: the agent writes the message at send time."),
    ).toBeVisible();
    expect(within(linha).queryByText("Generating preview…")).toBeNull();
    expect(screen.queryByText(/Previews:/)).toBeNull();
    expect(screen.getByText(/Websites checked:/)).toBeVisible();
  });

  it("'Avaliar o site' switch disabled: the counter warns instead of promising verification", async () => {
    api.get.mockImplementation(async () => {
      const base = fixture();
      return {
        data: {
          ...base,
          campaigns: base.campaigns.map((c) =>
            c.id === COMPLETA ? { ...c, search: { niche: "x", location: "y", avaliar_site: false } } : c,
          ),
          candidates: [candidato("i2", COMPLETA, empresa("Sem avaliação", "https://a.test/", null))],
        },
      };
    });
    openPage();
    await screen.findByRole("row", { name: /Sem avaliação/ });
    expect(screen.getByText(/Automatic evaluation off for this search/)).toBeVisible();
    expect(screen.queryByText(/Websites checked:/)).toBeNull();
  });

  it("search form: both switches start enabled and are sent in the request; without evaluation, preview is disabled", async () => {
    openPage();
    const avaliar = await screen.findByLabelText("Evaluate each company's website automatically");
    const previa = screen.getByLabelText("Generate the message preview automatically (uses AI credit)");
    expect(avaliar).toBeChecked();
    expect(previa).toBeChecked();
    fireEvent.click(avaliar);
    expect(previa).toBeDisabled();
    expect(previa).not.toBeChecked();
    fireEvent.change(screen.getByLabelText("Audience or segment"), { target: { value: "clínicas" } });
    fireEvent.change(screen.getByLabelText("City or region"), { target: { value: "Sorocaba, SP" } });
    fireEvent.click(screen.getByRole("button", { name: "Search businesses" }));
    await waitFor(() => expect(api.post).toHaveBeenCalled());
    const corpo = JSON.stringify(api.post.mock.calls[0]);
    expect(corpo).toContain('"avaliar_site":false');
    expect(corpo).toContain('"gerar_previa":false');
  });

  it("an expired preview (website checked again) is not shown as ready or 'gerando'", async () => {
    api.get.mockImplementation(async () => ({
      data: estado([
        candidato("v1", COMPLETA, {
          ...empresa("Prévia vencida", "https://saudavel.test/", SITE_OK),
          previa: { ...PREVIA_VALIDA, baseada_em: "site-ok@2020-01-01T00:00:00.000Z" },
        }),
      ]),
    }));
    openPage();
    const linha = await screen.findByRole("row", { name: /Prévia vencida/ });
    expect(within(linha).queryByTitle(TEXTO_LONGO)).toBeNull();
    expect(within(linha).queryByText("Generating preview…")).toBeNull();
    expect(within(linha).getByText(/Preview outdated:/)).toBeVisible();
  });

  it("'x de y' counters count only selected companies", async () => {
    api.get.mockImplementation(async () => ({
      data: estado([
        // verificada + com prévia
        candidato("k1", COMPLETA, {
          ...empresa("K1", "https://saudavel.test/", SITE_OK),
          previa: PREVIA_VALIDA,
        }),
        // verificada, sem prévia
        candidato("k2", COMPLETA, empresa("K2", "https://saudavel.test/", SITE_OK)),
        // sem site na web: verificada (derivado), sem prévia
        candidato("k3", COMPLETA, empresa("K3", null, null)),
        // ainda por verificar
        candidato("k4", COMPLETA, empresa("K4", "https://a.test/", null)),
        // desmarcada: fora das duas contas
        candidato("k5", COMPLETA, empresa("K5", "https://e.test/", null), false),
      ]),
    }));
    openPage();
    expect(await screen.findByText(/Websites checked:/)).toHaveTextContent(
      "Websites checked: 3 of 4 · Previews: 1 of 4",
    );
  });

  it("a campaign without an agent counts only websites (the preview cannot be generated)", async () => {
    openPage();
    fireEvent.click(await screen.findByRole("button", { name: /Imobiliária parcial/ }));
    const contador = await screen.findByText(/Websites checked:/);
    expect(contador).toHaveTextContent("Websites checked: 0 of 1");
    expect(contador).not.toHaveTextContent("Previews");
  });

  it("legacy campaign (automatic preview disabled): manual 'Prévia da abordagem' button stays enabled (doc 163, B)", async () => {
    api.get.mockImplementation(async () => {
      const base = fixture();
      return {
        data: {
          ...base,
          campaigns: base.campaigns.map((c) =>
            c.id === COMPLETA ? { ...c, search: { niche: "x", location: "y" } } : c,
          ),
          candidates: [candidato("m1", COMPLETA, empresa("Antiga com agente", "https://saudavel.test/", SITE_OK))],
        },
      };
    });
    openPage();
    const linha = await screen.findByRole("row", { name: /Antiga com agente/ });
    fireEvent.click(within(linha).getByRole("button", { name: "View details" }));
    const modal = await screen.findByRole("dialog");
    expect(within(modal).getByRole("button", { name: "Outreach preview" })).toBeEnabled();
    expect(within(modal).queryByText("Choose the agent in step 2 to see the preview.")).toBeNull();
  });

  it("details show the verification date and the next step for entries not yet approached", async () => {
    api.get.mockImplementation(async () => ({
      data: estado([
        candidato(
          "e1",
          COMPLETA,
          empresa("Site ruim nunca abordado", "https://ruim.test/", {
            ...SITE_OK,
            classe: "site-ruim",
            problemas: ["nao-mobile"],
          }),
        ),
      ]),
    }));
    openPage();
    const linha = await screen.findByRole("row", { name: /Site ruim nunca abordado/ });
    fireEvent.click(within(linha).getByRole("button", { name: "View details" }));
    const modal = await screen.findByRole("dialog");
    // SITE_OK.verificado_em = 2026-10-10T12:00Z; o locale da sessão de teste é pt-BR.
    expect(within(modal).getByText(/Checked on/)).toHaveTextContent("10/10/2026");
    expect(within(modal).queryByText(/Lead contatado sem resposta/)).toBeNull();
    expect(within(modal).getByText(/Generate the outreach preview, review it in your tone and send it over WhatsApp; when they reply, continue with the strategy above\./)).toBeVisible();
  });

  it("a company without a website shows no verification date: the verdict is derived, nobody verified it", async () => {
    openPage();
    const linha = await screen.findByRole("row", { name: /Sem site nenhum/ });
    fireEvent.click(within(linha).getByRole("button", { name: "View details" }));
    const modal = await screen.findByRole("dialog");
    // Controle positivo: a auditoria do derivado está na janela.
    expect(within(modal).getByText("No website of their own")).toBeVisible();
    expect(within(modal).queryByText(/Checked on/)).toBeNull();
  });

  it("a SAVED no-website verdict also shows no date: vereditoPuro opens no connection", async () => {
    // A cura de site-enrich.ts grava o sem-site com o instante do UPDATE; a prova
    // de tela de 21/10 mostrou "Verificado em 21/10/2026" numa empresa sem site.
    const semSiteGravado = { ...SITE_OK, classe: "sem-site", checklist: { tem: [], falta: [] }, final_url: null, http_status: null, tempo_ms: 0 };
    api.get.mockImplementation(async () => {
      const f = fixture();
      f.candidates[1] = candidato("c2", COMPLETA, empresa("Sem site nenhum", null, semSiteGravado));
      return { data: f };
    });
    openPage();
    const linha = await screen.findByRole("row", { name: /Sem site nenhum/ });
    fireEvent.click(within(linha).getByRole("button", { name: "View details" }));
    const modal = await screen.findByRole("dialog");
    expect(within(modal).getByText("No website of their own")).toBeVisible();
    expect(within(modal).queryByText(/Checked on/)).toBeNull();
  });

  it("the manual 'Prévia da abordagem' button remains in details", async () => {
    openPage();
    const linha = await screen.findByRole("row", { name: /Com site saudável/ });
    fireEvent.click(within(linha).getByRole("button", { name: "View details" }));
    const modal = await screen.findByRole("dialog");
    expect(within(modal).getByRole("button", { name: "Outreach preview" })).toBeEnabled();
  });
});

describe("H: reloads automatically while preparation remains and stops when nothing remains", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });
  const passar = (ms: number) =>
    act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });

  it("a new search in progress with an EMPTY list reloads until companies arrive", async () => {
    const buscando = {
      ...estado([]),
      campaigns: fixture().campaigns.map((c) =>
        c.id === COMPLETA ? { ...c, search_status: "running", result_count: 0 } : c,
      ),
    };
    const concluida = estado([
      candidato("b1", COMPLETA, {
        ...empresa("B1", "https://saudavel.test/", SITE_OK),
        previa: PREVIA_VALIDA,
      }),
    ]);
    api.get.mockResolvedValueOnce({ data: buscando }).mockResolvedValue({ data: concluida });
    openPage();
    await passar(100);
    expect(api.get).toHaveBeenCalledTimes(1);
    await passar(10_000);
    expect(api.get).toHaveBeenCalledTimes(2); // a busca andava: recarregou sem F5
    await passar(60_000);
    expect(api.get).toHaveBeenCalledTimes(2); // busca concluída e nada por preparar: parou
  });

  it("with everything ready (websites verified and previews generated), does NOT reload", async () => {
    api.get.mockImplementation(async () => ({
      data: estado([
        candidato("r1", COMPLETA, {
          ...empresa("R1", "https://saudavel.test/", SITE_OK),
          previa: PREVIA_VALIDA,
        }),
        candidato("r2", COMPLETA, {
          ...empresa("R2", null, null),
          previa: { ...PREVIA_VALIDA, baseada_em: "sem-site@derivado" },
        }),
      ]),
    }));
    openPage();
    await passar(100);
    expect(api.get).toHaveBeenCalledTimes(1);
    await passar(60_000);
    expect(api.get).toHaveBeenCalledTimes(1);
  });

  it("with previews pending, reloads every 10 s and STOPS when previews arrive", async () => {
    const pendente = estado([
      candidato("s1", COMPLETA, empresa("S1", "https://saudavel.test/", SITE_OK)),
    ]);
    const pronto = estado([
      candidato("s1", COMPLETA, {
        ...empresa("S1", "https://saudavel.test/", SITE_OK),
        previa: PREVIA_VALIDA,
      }),
    ]);
    api.get.mockResolvedValueOnce({ data: pendente }).mockResolvedValue({ data: pronto });
    openPage();
    await passar(100);
    expect(api.get).toHaveBeenCalledTimes(1);
    await passar(10_000);
    expect(api.get).toHaveBeenCalledTimes(2); // recarregou: havia prévia por gerar
    await passar(60_000);
    expect(api.get).toHaveBeenCalledTimes(2); // e parou: os dois contadores zeraram
  });

  it("with a website pending verification, reloads and stops when the verdict and preview arrive", async () => {
    const pendente = estado([candidato("v1", COMPLETA, empresa("V1", "https://a.test/", null))]);
    const verificado = estado([
      candidato("v1", COMPLETA, {
        ...empresa("V1", "https://a.test/", SITE_OK),
        previa: PREVIA_VALIDA,
      }),
    ]);
    api.get.mockResolvedValueOnce({ data: pendente }).mockResolvedValue({ data: verificado });
    openPage();
    await passar(100);
    await passar(10_000);
    expect(api.get).toHaveBeenCalledTimes(2);
    await passar(60_000);
    expect(api.get).toHaveBeenCalledTimes(2);
  });

  it("a campaign without an agent does not keep reloading for a preview that will never arrive", async () => {
    api.get.mockImplementation(async () => ({
      data: estado([
        candidato("n1", PARCIAL, empresa("N1", null, null)),
        candidato("n2", PARCIAL, empresa("N2", "https://saudavel.test/", SITE_OK)),
      ]),
    }));
    openPage();
    await passar(100);
    await passar(60_000);
    expect(api.get).toHaveBeenCalledTimes(1);
  });

  it("deselected and already approached entries do not keep reloading active", async () => {
    api.get.mockImplementation(async () => ({
      data: estado([
        candidato("d1", COMPLETA, empresa("D1", "https://saudavel.test/", SITE_OK), false),
        {
          ...candidato("d2", COMPLETA, empresa("D2", "https://saudavel.test/", SITE_OK)),
          status: "sent",
        },
      ]),
    }));
    openPage();
    await passar(100);
    await passar(60_000);
    expect(api.get).toHaveBeenCalledTimes(1);
  });
});

describe("WhatsApp checked before outreach (lib/prospecting/whatsapp.ts)", () => {
  function comWhatsapp() {
    const f = fixture();
    const com = { ...empresa("Tem zap", "https://z.test/", SITE_OK), whatsapp: { existe: true, verificado_em: "2026-11-02T12:00:00Z" } };
    const sem = { ...empresa("Fixo sem zap", "https://f2.test/", SITE_OK), whatsapp: { existe: false, verificado_em: "2026-11-02T12:00:00Z" } };
    f.candidates.push(candidato("c7", COMPLETA, com), candidato("c8", COMPLETA, sem, false));
    return f;
  }

  it("the counter reports how many were checked and how many were excluded for lacking WhatsApp", async () => {
    api.get.mockImplementation(async () => ({ data: comWhatsapp() }));
    openPage();
    // 7 empresas com telefone na campanha (c1–c5, c7, c8); 2 conferidas, 1 sem WhatsApp.
    expect(
      await screen.findByText(/1 no WhatsApp, left out of outreach/),
    ).toHaveTextContent("(1 no WhatsApp, left out of outreach)");
    expect(within(screen.getByRole("row", { name: /Tem zap/ })).getByText("Has WhatsApp")).toBeVisible();
  });

  it("without any verdict (module disabled or no QR connection), the WhatsApp counter is absent", async () => {
    api.get.mockImplementation(async () => ({ data: fixture() }));
    openPage();
    await screen.findByText(/Websites checked:/);
    expect(screen.queryByText(/WhatsApp checked:/)).toBeNull();
  });

  it("entries without WhatsApp appear only among deselected entries with a reason and no checkbox to reselect", async () => {
    api.get.mockImplementation(async () => ({ data: comWhatsapp() }));
    openPage();
    await screen.findByText(/WhatsApp checked:/);
    expect(screen.queryByRole("row", { name: /Fixo sem zap/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Show unchecked/ }));
    const linha = await screen.findByRole("row", { name: /Fixo sem zap/ });
    expect(within(linha).getByText("No WhatsApp")).toBeVisible();
    expect(within(linha).queryByRole("checkbox")).toBeNull();
    // A desmarcada pelo operador (c5) continua marcável: a trava é só de quem não tem WhatsApp.
    expect(within(screen.getByRole("row", { name: /Desmarcada/ })).getByRole("checkbox")).toBeVisible();
  });
});

describe("the agent warning (issue #4118)", () => {
  const RECUSA =
    'The published agent doesn\'t have access to the pipeline "Clínicas". Check that pipeline in "Organizes the system" › "Which deals it can work on". The campaign uses the agent\'s published version: the adjustment only applies after publishing.';

  it("uses the agent link identified by the server, not the list's agent", async () => {
    api.post.mockRejectedValueOnce(
      new ApiError(422, "prospecting_agent_incompleto", { agent_id: AGENT }, "req-4118", RECUSA),
    );
    openPage();
    fireEvent.click(await screen.findByRole("button", { name: /Start AI outreach/ }));

    const alerta = await screen.findByRole("alert");
    expect(alerta).toHaveTextContent(/published version/);
    expect(within(alerta).getByTestId("abrir-o-agente")).toHaveAttribute(
      "href",
      `/app/ai/agents/${AGENT}`,
    );
  });

  it("without `agent_id` in the error, invents no link: the sentence stays on its own", async () => {
    api.post.mockRejectedValueOnce(
      new ApiError(422, "prospecting_agent_incompleto", undefined, "req-4118", RECUSA),
    );
    openPage();
    fireEvent.click(await screen.findByRole("button", { name: /Start AI outreach/ }));

    const alerta = await screen.findByRole("alert");
    expect(alerta).toHaveTextContent(/published version/);
    expect(within(alerta).queryByTestId("abrir-o-agente")).toBeNull();
  });
});

describe("voice and vocabulary in view (issue #4360)", () => {
  it("the card appears without clicking 'Configurar busca'", async () => {
    openPage();
    expect(
      await screen.findByRole("heading", { name: "Voice and vocabulary" }),
    ).toBeVisible();
    // A chave da busca continua atrás do botão: o card da voz saiu de lá, o
    // painel inteiro não.
    expect(screen.queryByLabelText("Apify key")).toBeNull();
  });

  it("saves through the SAME per-organization PATCH (no new endpoint)", async () => {
    openPage();
    fireEvent.change(await screen.findByLabelText("Your name"), {
      target: { value: "Marcos" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save personalization" }));
    await waitFor(() =>
      expect(api.patch).toHaveBeenCalledWith(
        "/api/v1/settings/prospeccao",
        expect.objectContaining({ vendedor_nome: "Marcos" }),
      ),
    );
    expect(await screen.findByText("Personalization saved.")).toBeVisible();
  });
});

describe("download the campaign list (issue #4360)", () => {
  const RESUMO_URL = `/api/v1/prospecting/${COMPLETA}/exportar?resumo=1`;
  /** A única promessa escrita na tela de que quem pediu para parar não sai no arquivo. */
  const FRASE_DO_CARTAO =
    "Download list has two options: only the companies that haven't been contacted yet, or all of them, with each one's status. Those who asked to stop, personal contacts and those whose data was deleted are left out of both lists.";

  function comResumo(estado: unknown, resumo: unknown): (url: string) => Promise<unknown> {
    return async (url: string) => (url === RESUMO_URL ? { data: resumo } : { data: estado });
  }

  async function abrirMenu() {
    const user = userEvent.setup({ delay: null });
    openPage();
    fireEvent.click(await screen.findByRole("button", { name: /Clínicas de estética/ }));
    await user.click(await screen.findByTestId("baixar-lista"));
    return user;
  }

  it("completed campaign: 'Todas (M)' downloads the full list, and the screen reports how many were excluded", async () => {
    const base = fixture();
    const concluida = {
      ...base,
      campaigns: base.campaigns.map((c) => (c.id === COMPLETA ? { ...c, status: "completed" } : c)),
      candidates: ["c1", "c2", "c3"].map((id) => ({
        ...candidato(id, COMPLETA, empresa(`Abordada ${id}`, "https://a.test/", null)),
        status: "sent",
        attempted_at: "2026-11-01T12:00:00.000Z",
        progress: "sent",
      })),
    };
    api.get.mockImplementation(
      comResumo(concluida, {
        total: 3,
        nao_abordadas: 0,
        todas: 2,
        fora_da_lista: { dados_apagados: 0, pediu_para_parar: 1, ficha_pessoal: 0 },
        truncada: false,
      }),
    );
    await abrirMenu();

    const todas = await screen.findByRole("menuitem", { name: "All (2)" });
    expect(todas).toHaveAttribute("href", `/api/v1/prospecting/${COMPLETA}/exportar?quem=todas`);
    // Nada para abordar: o item existe, diz zero e não vira link de arquivo vazio.
    const soNaoAbordadas = screen.getByRole("menuitem", { name: "Only the ones not contacted (0)" });
    expect(soNaoAbordadas).toHaveAttribute("aria-disabled", "true");
    expect(soNaoAbordadas).not.toHaveAttribute("href");
    expect(screen.getByTestId("baixar-lista-fora")).toHaveTextContent(
      "1 company is left out of both lists because it asked to stop, is a personal contact or had its data deleted.",
    );
    expect(api.get).toHaveBeenCalledWith(RESUMO_URL);
    // Na concluída a frase continua prometendo o que o arquivo cumpre.
    expect(screen.getByText(FRASE_DO_CARTAO)).toBeInTheDocument();
  });

  it("menu counts come from the server, not a filter of on-screen candidates", async () => {
    // A tela tem 5 não abordadas na COMPLETA; o servidor achou 2 que pediram
    // para parar pelo telefone. O menu mostra o que o arquivo leva.
    api.get.mockImplementation(
      comResumo(fixture(), {
        total: 5,
        nao_abordadas: 3,
        todas: 3,
        fora_da_lista: { dados_apagados: 0, pediu_para_parar: 2, ficha_pessoal: 0 },
        truncada: false,
      }),
    );
    await abrirMenu();

    const naoAbordadas = await screen.findByRole("menuitem", { name: "Only the ones not contacted (3)" });
    expect(naoAbordadas).toHaveAttribute(
      "href",
      `/api/v1/prospecting/${COMPLETA}/exportar?quem=nao_abordadas`,
    );
    expect(screen.getByRole("menuitem", { name: "All (3)" })).toBeVisible();
    expect(screen.getByTestId("baixar-lista-fora")).toHaveTextContent(
      "2 companies are left out of both lists because they asked to stop, are personal contacts or had their data deleted.",
    );
  });

  it("the count is requested only when the menu opens", async () => {
    openPage();
    fireEvent.click(await screen.findByRole("button", { name: /Clínicas de estética/ }));
    expect(await screen.findByTestId("baixar-lista")).toHaveTextContent("Download list");
    expect(api.get).not.toHaveBeenCalledWith(RESUMO_URL);
  });

  it("when counting fails, the menu warns and neither item becomes a file link", async () => {
    api.get.mockImplementation(async (url: string) => {
      if (url === RESUMO_URL) throw new Error("falhou");
      return { data: fixture() };
    });
    await abrirMenu();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "We couldn't count the companies. Close and reopen the menu to try again.",
    );
    // Sem a contagem ninguém sabe se há o que baixar: um `<a download>` ali
    // salvaria o corpo da recusa (422) como se fosse a planilha.
    for (const nome of ["All", "Only the ones not contacted"]) {
      const item = screen.getByRole("menuitem", { name: nome });
      expect(item).toHaveAttribute("aria-disabled", "true");
      expect(item).not.toHaveAttribute("href");
    }
  });

  it("while counting, both items wait disabled", async () => {
    api.get.mockImplementation(async (url: string) => {
      if (url === RESUMO_URL) return new Promise(() => {});
      return { data: fixture() };
    });
    await abrirMenu();
    expect(await screen.findByText("Counting the companies…")).toBeVisible();
    for (const nome of ["All", "Only the ones not contacted"]) {
      const item = screen.getByRole("menuitem", { name: nome });
      expect(item).toHaveAttribute("aria-disabled", "true");
      expect(item).not.toHaveAttribute("href");
    }
  });

  /** Cada pedido do resumo fica pendurado até o teste decidir o que ele devolve. */
  function resumoNaMao() {
    const pedidos: { resolver: (r: unknown) => void; falhar: (e: Error) => void }[] = [];
    api.get.mockImplementation(async (url: string) => {
      if (url !== RESUMO_URL) return { data: fixture() };
      return new Promise((resolve, reject) => {
        pedidos.push({ resolver: (r) => resolve({ data: r }), falhar: reject });
      });
    });
    return pedidos;
  }

  function pedido<T>(pedidos: T[], i: number): T {
    const p = pedidos[i];
    if (!p) throw new Error(`o pedido ${i + 1} do resumo não chegou`);
    return p;
  }

  const TRES_NAO_ABORDADAS = {
    total: 5,
    nao_abordadas: 3,
    todas: 5,
    fora_da_lista: { dados_apagados: 0, pediu_para_parar: 0, ficha_pessoal: 0 },
    truncada: false,
  };

  async function fecharEReabrir(user: ReturnType<typeof userEvent.setup>) {
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("menuitem")).toBeNull());
    await user.click(screen.getByTestId("baixar-lista"));
  }

  it("when reopening, the previous count does not become a link while recounting", async () => {
    const pedidos = resumoNaMao();
    const user = await abrirMenu();
    await waitFor(() => expect(pedidos).toHaveLength(1));
    pedido(pedidos, 0).resolver(TRES_NAO_ABORDADAS);
    expect(await screen.findByRole("menuitem", { name: "Only the ones not contacted (3)" })).toHaveAttribute(
      "href",
    );

    // Fechado o menu, o worker aborda as 3. Reaberto, o (3) antigo não pode baixar.
    await fecharEReabrir(user);
    await waitFor(() => expect(pedidos).toHaveLength(2));
    expect(await screen.findByText("Counting the companies…")).toBeVisible();
    for (const nome of ["All", "Only the ones not contacted"]) {
      const item = screen.getByRole("menuitem", { name: nome });
      expect(item).toHaveAttribute("aria-disabled", "true");
      expect(item).not.toHaveAttribute("href");
    }

    pedido(pedidos, 1).resolver({ ...TRES_NAO_ABORDADAS, nao_abordadas: 0 });
    const soNaoAbordadas = await screen.findByRole("menuitem", { name: "Only the ones not contacted (0)" });
    expect(soNaoAbordadas).toHaveAttribute("aria-disabled", "true");
    expect(soNaoAbordadas).not.toHaveAttribute("href");
    expect(screen.queryByText("Counting the companies…")).toBeNull();
  });

  it("when reopening, if the new count fails, the old number is not clickable beside the warning", async () => {
    const pedidos = resumoNaMao();
    const user = await abrirMenu();
    await waitFor(() => expect(pedidos).toHaveLength(1));
    pedido(pedidos, 0).resolver(TRES_NAO_ABORDADAS);
    await screen.findByRole("menuitem", { name: "Only the ones not contacted (3)" });

    await fecharEReabrir(user);
    await waitFor(() => expect(pedidos).toHaveLength(2));
    pedido(pedidos, 1).falhar(new Error("falhou"));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "We couldn't count the companies. Close and reopen the menu to try again.",
    );
    for (const nome of ["All", "Only the ones not contacted"]) {
      const item = screen.getByRole("menuitem", { name: nome });
      expect(item).toHaveAttribute("aria-disabled", "true");
      expect(item).not.toHaveAttribute("href");
    }
  });

  it("after a failure, reopening shows only 'Contando' without the error warning", async () => {
    // Contou, depois falhou: o react-query guarda a contagem velha E o erro, e
    // o erro continua de pé durante a contagem seguinte.
    const pedidos = resumoNaMao();
    const user = await abrirMenu();
    await waitFor(() => expect(pedidos).toHaveLength(1));
    pedido(pedidos, 0).resolver(TRES_NAO_ABORDADAS);
    await screen.findByRole("menuitem", { name: "Only the ones not contacted (3)" });
    await fecharEReabrir(user);
    await waitFor(() => expect(pedidos).toHaveLength(2));
    pedido(pedidos, 1).falhar(new Error("falhou"));
    await screen.findByRole("alert");

    await fecharEReabrir(user);
    await waitFor(() => expect(pedidos).toHaveLength(3));
    expect(await screen.findByText("Counting the companies…")).toBeVisible();
    expect(screen.queryByRole("alert")).toBeNull();

    pedido(pedidos, 2).resolver(TRES_NAO_ABORDADAS);
    expect(await screen.findByRole("menuitem", { name: "Only the ones not contacted (3)" })).toHaveAttribute(
      "href",
      `/api/v1/prospecting/${COMPLETA}/exportar?quem=nao_abordadas`,
    );
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("the sentence below the card promises that people who requested stopping are excluded from the file", async () => {
    openPage();
    fireEvent.click(await screen.findByRole("button", { name: /Clínicas de estética/ }));
    expect(await screen.findByText(FRASE_DO_CARTAO)).toBeVisible();
  });

  it("a campaign without any companies shows neither the button nor the sentence", async () => {
    api.get.mockImplementation(async () => ({ data: { ...fixture(), candidates: [] } }));
    openPage();
    fireEvent.click(await screen.findByRole("button", { name: /Clínicas de estética/ }));
    await screen.findByRole("heading", { name: "Clínicas de estética" });
    expect(screen.queryByTestId("baixar-lista")).toBeNull();
    expect(screen.queryByText(FRASE_DO_CARTAO)).toBeNull();
  });
});
