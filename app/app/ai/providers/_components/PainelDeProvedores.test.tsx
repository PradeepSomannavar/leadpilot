import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { PainelDeProvedores } from "./PainelDeProvedores";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/app/app/ai/credentials/_actions", () => ({ refreshCredentialsView: vi.fn() }));

const PROVEDORES = {
  papeis: { entender: { rotulo: "Understand the conversation", explicacao: "" } },
  pontos: [
    {
      id: "sentiment_classify",
      rotulo: "Measure the conversation's mood",
      oQueFaz: "Avalia se o cliente está satisfeito ou irritado.",
      papel: "entender",
      exige: {},
      sintomaDeFalha: "Cliente irritado não é escalado.",
      fixo: null,
      mandadoPeloAgente: false,
      efetivo: {
        provider: "anthropic",
        modelId: "claude-haiku-4-5",
        credentialId: null,
        baseUrl: null,
        origem: "padrao_da_organizacao",
        porQue: "padrão da empresa",
      },
      avisos: [],
    },
  ],
  provedores: [],
  credenciais: [],
  modelos: [],
  padrao: { provider: "anthropic", defaultModel: "claude-haiku-4-5" },
  podeEditar: false,
};

function jev(enabled: boolean) {
  return {
    provedor: {
      rotulo: "Jev (TypeSafe AI)",
      quandoUsar: "Não conversa com o cliente.",
      ondePegarAChave: "https://console.typesafe.ai/keys",
      prefixoDaChave: "apikey_…",
    },
    chave: { existe: true, validada: true, credencial_id: "c1", rotulo: "Jev", erro_de_validacao: null },
    config: { ligado: enabled, modo: "observacao", aceite: enabled ? { em: "2026-09-20T00:00:00Z", por: "u1" } : null },
    tarefas: [{ id: "sentiment_classify", rotulo: "Measure the conversation's mood", oQueOJevFaz: "Percebe." }],
    tem_ia_de_sempre: true,
    numeros: {
      dias: 7,
      decisoes: 0,
      custo_cents: 0,
      latencia_media_ms: null,
      reservas: 0,
      observacao: { dias: 30, comparadas: 0, concordaram: 0 },
    },
    ultima_falha: null,
    pode_editar: false,
  };
}

let jevEnabled = true;

beforeEach(() => {
  jevEnabled = true;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      const data =
        url === "/api/v1/ai/jev"
          ? jev(jevEnabled)
          : url === "/api/v1/ai/voz"
            ? { voiceId: null, vozesDisponiveis: [], temCredencial: false }
            : PROVEDORES;
      return new Response(JSON.stringify({ data }), { status: 200 });
    }),
  );
});

afterEach(() => vi.unstubAllGlobals());

function renderCard() {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <PainelDeProvedores />
    </QueryClientProvider>,
  );
}

describe("PainelDeProvedores — Jev card", () => {
  it("places Jev's card directly below the default model", async () => {
    renderCard();
    const jevCard = await screen.findByTestId("cartao-do-jev");
    const padrao = screen.getByTestId("cartao-do-padrao");
    expect(padrao.compareDocumentPosition(jevCard) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("shows who decides on the point card when Jev is enabled", async () => {
    renderCard();
    await screen.findByTestId("cartao-do-jev");
    fireEvent.click(screen.getByTestId("avancado-entender"));
    expect(screen.getByTestId("jev-no-ponto-sentiment_classify")).toHaveTextContent(
      "Jev observes; the model below still decides.",
    );
  });

  it("says Jev ADDS to the model when manipulation decides, rather than replacing it as fallback", async () => {
    const point = PROVEDORES.pontos[0]!;
    const jailbreak = { ...point, id: "jailbreak_detect", rotulo: "Block manipulation attempts", papel: "proteger" };
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        const data =
          url === "/api/v1/ai/jev"
            ? {
                ...jev(true),
                por_tarefa: [
                  { id: "manipulacao", ponto: "jailbreak_detect", rotulo: "x", oQueFaz: "x", estado: "decidindo", novo: false },
                ],
              }
            : { ...PROVEDORES, pontos: [jailbreak] };
        return new Response(JSON.stringify({ data }), { status: 200 });
      }),
    );
    renderCard();
    await screen.findByTestId("cartao-do-jev");
    fireEvent.click(screen.getByTestId("avancado-proteger"));
    expect(screen.getByTestId("jev-no-ponto-jailbreak_detect")).toHaveTextContent(
      "The model below decides; Jev adds its signal, without ever clearing the model’s.",
    );
  });

  it("still calls the point's model on every message when routing decides", async () => {
    const point = PROVEDORES.pontos[0]!;
    const router = { ...point, id: "intent_router", rotulo: "Choose which agent handles it", papel: "entender" };
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        const data =
          url === "/api/v1/ai/jev"
            ? {
                ...jev(true),
                por_tarefa: [
                  { id: "roteador", ponto: "intent_router", rotulo: "x", oQueFaz: "x", estado: "decidindo", novo: false },
                ],
              }
            : { ...PROVEDORES, pontos: [router] };
        return new Response(JSON.stringify({ data }), { status: 200 });
      }),
    );
    renderCard();
    await screen.findByTestId("cartao-do-jev");
    fireEvent.click(screen.getByTestId("avancado-entender"));
    const row = screen.getByTestId("jev-no-ponto-intent_router");
    expect(row).not.toHaveTextContent(/mede primeiro/);
    expect(row).toHaveTextContent("Jev’s choice counts, but the model below keeps being called on every message:");
  });

  it("omits Jev from the point card when disabled", async () => {
    jevEnabled = false;
    renderCard();
    await screen.findByTestId("cartao-do-jev");
    fireEvent.click(screen.getByTestId("avancado-entender"));
    expect(screen.getByTestId("ponto-sentiment_classify")).toBeInTheDocument();
    expect(screen.queryByTestId("jev-no-ponto-sentiment_classify")).toBeNull();
  });
});

describe("PainelDeProvedores — mobile card header (issue #3929)", () => {
  const REPORTED_POINTS = [
    "agent_turn",
    "operator_turn",
    "proposal_assistant",
    "proposal_fill_from_conversation",
  ];

  const point = (id: string) => ({
    ...PROVEDORES.pontos[0]!,
    id,
    rotulo: `Ponto ${id}`,
    oQueFaz: "Responde cada mensagem que o cliente manda, com a personalidade da versão publicada.",
    papel: "conversar",
    exige: { tools: true },
  });

  function renderFour() {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        const data =
          url === "/api/v1/ai/jev"
            ? jev(false)
            : url === "/api/v1/ai/voz"
              ? { voiceId: null, vozesDisponiveis: [], temCredencial: false }
              : {
                  ...PROVEDORES,
                  papeis: { conversar: { rotulo: "Conversar", explicacao: "" } },
                  pontos: REPORTED_POINTS.map((id) => point(id)),
                  modelos: [
                    {
                      provider: "anthropic",
                      model_id: "claude-haiku-4-5",
                      display_name: "Claude Haiku 4.5",
                      supports_tools: true,
                      supports_vision: false,
                      input_price_per_million_cents: 100,
                    },
                  ],
                  podeEditar: true,
                };
        return new Response(JSON.stringify({ data }), { status: 200 });
      }),
    );
    renderCard();
  }

  function headerFor(id: string) {
    const card = screen.getByTestId(`ponto-${id}`);
    const titulo = within(card).getByRole("heading", { name: `Ponto ${id}` });
    const titleRow = titulo.parentElement as HTMLElement;
    const textBlock = titleRow.parentElement as HTMLElement;
    const header = textBlock.parentElement as HTMLElement;
    const modelBlock = screen.getByTestId(`origem-${id}`).parentElement as HTMLElement;
    return { cartao: card, titulo, linhaDoTitulo: titleRow, blocoDeTexto: textBlock, cabecalho: header, blocoDoModelo: modelBlock };
  }

  const classes = (el: HTMLElement) => el.className.split(/\s+/);

  it.each(REPORTED_POINTS)("%s: text is no longer squeezed by `flex-1`", async (id) => {
    renderFour();
    fireEvent.click(await screen.findByTestId("avancado-conversar"));

    const { titulo, linhaDoTitulo: titleRow, blocoDeTexto: textBlock, cabecalho: header } = headerFor(id);
    // The title-and-description block does not need a zero baseline.
    expect(classes(textBlock)).not.toContain("flex-1");
    expect(classes(textBlock)).toContain("min-w-0");
    // The header is not a flex row (which previously allowed the text to shrink).
    expect(classes(header)).toContain("grid");
    expect(classes(header)).not.toContain("flex");
    expect(classes(header)).not.toContain("flex-wrap");
    // One column below md; the two-column layout starts at md.
    expect(classes(header).filter((c) => /^grid-cols-/.test(c))).toEqual([]);
    expect(classes(header).filter((c) => /grid-cols-/.test(c))).toEqual([
      "md:grid-cols-[minmax(0,1fr)_auto]",
    ]);
    // Let the badge row wrap, not the title; keep the title intact.
    expect(classes(titleRow)).toContain("flex-wrap");
    expect(classes(titleRow)).toContain("items-center");
    expect(classes(titleRow)).not.toContain("items-start");
    expect(classes(titulo)).not.toContain("break-all");
    expect(classes(titulo)).not.toContain("truncate");
  });

  it.each(REPORTED_POINTS)(
    "%s: the point selector remains and the model/origin moves to the next line",
    async (id) => {
      renderFour();
      fireEvent.click(await screen.findByTestId("avancado-conversar"));

    // Leave the selector unchanged (44px tall, 57–318px wide per the report),
    // in the card with its existing test ID.
      expect(screen.getByTestId(`modelo-${id}`)).toBeInTheDocument();
      expect(screen.getByTestId(`provider-${id}`)).toBeInTheDocument();

      const { blocoDoModelo: modelBlock } = headerFor(id);
    // Below md: its own row, left-aligned rather than right of the text.
      expect(classes(modelBlock)).toContain("text-left");
      expect(classes(modelBlock)).not.toContain("text-right");
    // At md and above: return to column 2, first row, right-aligned.
      expect(classes(modelBlock)).toContain("md:col-start-2");
      expect(classes(modelBlock)).toContain("md:row-start-1");
      expect(classes(modelBlock)).toContain("md:text-right");
    },
  );

  it.each(REPORTED_POINTS)(
    "%s: above md the header stays inline (two columns)",
    async (id) => {
      renderFour();
      fireEvent.click(await screen.findByTestId("avancado-conversar"));

      const { cabecalho: header, blocoDoModelo: modelBlock } = headerFor(id);
      expect(classes(header)).toContain("md:grid-cols-[minmax(0,1fr)_auto]");
      expect(classes(header)).not.toContain("flex-col");
      expect(classes(header).filter((c) => /^(grid-cols-1|grid-rows-)/.test(c))).toEqual([]);
      expect(classes(header).filter((c) => /^sm:/.test(c))).toEqual([]);
    // Same row as the text and right-aligned, as before at md and above.
      expect(classes(modelBlock)).toContain("md:row-start-1");
      expect(classes(modelBlock)).toContain("md:text-right");
      expect(classes(modelBlock)).toContain("md:col-start-2");
    },
  );
});

describe("PainelDeProvedores — fixed-menu point", () => {
  it("opens on the default ('Automatic') when there is no binding and the effective value is not in the menu", async () => {
    const transcricao = {
      ...PROVEDORES.pontos[0]!,
      id: "transcricao_de_audio",
      rotulo: "Listen to the client's audio",
      papel: "perceber",
      fixo: {
        razao: "Transcrição não fala a API de chat.",
        opcoes: [
          { provider: "openai", modelId: "whisper-1", rotulo: "Automatic" },
          { provider: "elevenlabs", modelId: "scribe_v1", rotulo: "ElevenLabs (Scribe)" },
        ],
      },
    // Without an OpenAI key, the setup steps show the provider with no model.
      efetivo: {
        provider: "openai",
        modelId: null,
        credentialId: null,
        baseUrl: null,
        origem: "fixo_do_produto",
        porQue: "fixo do produto",
      },
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        const data =
          url === "/api/v1/ai/jev"
            ? jev(false)
            : url === "/api/v1/ai/voz"
              ? { voiceId: null, vozesDisponiveis: [], temCredencial: false }
              : {
                  ...PROVEDORES,
                  papeis: { perceber: { rotulo: "See and hear", explicacao: "" } },
                  pontos: [transcricao],
                  podeEditar: true,
                };
        return new Response(JSON.stringify({ data }), { status: 200 });
      }),
    );
    renderCard();
    fireEvent.click(await screen.findByTestId("avancado-perceber"));
    expect(screen.getByTestId("servico-transcricao_de_audio")).toHaveTextContent("Automatic");
    expect(screen.getByTestId("salvar-transcricao_de_audio")).toBeEnabled();
  });
});

describe("PainelDeProvedores — agent voice (#4260, item 2)", () => {
  // Radix Select uses pointer capture and `scrollIntoView`; jsdom has neither
  // (the same test doubles as `components/ui/select.test.tsx`).
  beforeAll(() => {
    Element.prototype.hasPointerCapture ??= () => false;
    Element.prototype.setPointerCapture ??= () => {};
    Element.prototype.releasePointerCapture ??= () => {};
    Element.prototype.scrollIntoView ??= () => {};
  });

  const PROVIDER_VOICES = [
    { id: "21m00Tcm4TlvDq8ikWAM", nome: "Ana", idioma: "Português" },
    { id: "EXAVITQu4vr4xnSDxMaL", nome: "Beto", idioma: "Spanish" },
  ];

  function response(data: unknown, status = 200): Response {
    return new Response(JSON.stringify(status >= 400 ? data : { data: data }), { status });
  }

  function dublar(options: {
    voz: Record<string, unknown>;
    preview?: () => Response;
    patch?: () => Response;
  }) {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      const metodo = init?.method ?? "GET";
      if (url === "/api/v1/ai/voz" && metodo === "GET") return response(options.voz);
      if (url === "/api/v1/ai/voz" && metodo === "PATCH") {
        if (options.patch) return options.patch();
        const body = JSON.parse(String(init?.body ?? "{}")) as { voice_id?: string };
        return response({ voiceId: body.voice_id, modelId: null });
      }
      if (url === "/api/v1/ai/voz/preview" && metodo === "POST") {
        return options.preview
          ? options.preview()
          : response({ audioBase64: "AA==", mimeType: "audio/mpeg" });
      }
      if (url === "/api/v1/ai/jev") return response(jev(false));
      return response({ ...PROVEDORES, podeEditar: true });
    });
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  }

  function voicePatch(fetchMock: ReturnType<typeof vi.fn>) {
    const call = fetchMock.mock.calls.find(
      ([url, init]) => url === "/api/v1/ai/voz" && (init as RequestInit | undefined)?.method === "PATCH",
    );
    if (!call) return null;
    return JSON.parse(String((call[1] as RequestInit).body)) as { voice_id?: string };
  }

  it("(a) selecting a listed voice and saving persists the selected id", async () => {
    const fetchMock = dublar({
      voz: {
        voiceId: null,
        vozesDisponiveis: PROVIDER_VOICES.map((v) => v.id),
        catalogo: PROVIDER_VOICES,
        catalogoVeioDoProvedor: true,
        temCredencial: true,
      },
    });
    renderCard();

    // Show the name and language supplied by the provider catalog.
    const user = userEvent.setup();
    await user.click(await screen.findByTestId("voz-escolher-da-lista"));
    await user.click(await screen.findByRole("option", { name: "Ana — Português" }));
    expect(screen.getByTestId("voz-voice-id")).toHaveValue("21m00Tcm4TlvDq8ikWAM");

    fireEvent.click(screen.getByTestId("voz-salvar"));
    await waitFor(() => expect(voicePatch(fetchMock)).toEqual({ voice_id: "21m00Tcm4TlvDq8ikWAM" }));
  });

  it("(b) a manually entered id is accepted and saved even when absent from the list", async () => {
    const fetchMock = dublar({
      voz: {
        voiceId: null,
        vozesDisponiveis: PROVIDER_VOICES.map((v) => v.id),
        catalogo: PROVIDER_VOICES,
        catalogoVeioDoProvedor: true,
        temCredencial: true,
      },
    });
    renderCard();

    const field = await screen.findByTestId("voz-voice-id");
    // A customer's custom voice is not in `catalogo`, and that is NOT an error.
    fireEvent.change(field, { target: { value: "vozPropriaDoCliente123" } });
    fireEvent.click(screen.getByTestId("voz-salvar"));

    await waitFor(() => expect(voicePatch(fetchMock)).toEqual({ voice_id: "vozPropriaDoCliente123" }));
    expect(screen.queryByTestId("voz-erro-de-formato")).toBeNull();
  });

  it("(c) an invalid format is rejected in the UI without calling the API", async () => {
    const fetchMock = dublar({
      voz: { voiceId: null, vozesDisponiveis: [], catalogo: [], temCredencial: true },
    });
    renderCard();

    const field = await screen.findByTestId("voz-voice-id");
    fireEvent.change(field, { target: { value: "minha voz!" } });
    fireEvent.click(screen.getByTestId("voz-salvar"));

    expect(await screen.findByTestId("voz-erro-de-formato")).toHaveTextContent(
      "Invalid Voice ID: use only letters, numbers, hyphens and underscores (8 to 64 characters).",
    );
    expect(voicePatch(fetchMock)).toBeNull();
  });

  it("(d) a failed provider catalog falls back to the legacy list without a fatal error and keeps free-text input", async () => {
    dublar({
      voz: {
        voiceId: "21m00Tcm4TlvDq8ikWAM",
        vozesDisponiveis: ["21m00Tcm4TlvDq8ikWAM", "pNInz6obpgDQGcFmaJgB"],
        catalogo: [
          { id: "21m00Tcm4TlvDq8ikWAM", nome: "21m00Tcm4TlvDq8ikWAM", idioma: null },
          { id: "pNInz6obpgDQGcFmaJgB", nome: "pNInz6obpgDQGcFmaJgB", idioma: null },
        ],
        catalogoVeioDoProvedor: false,
        temCredencial: true,
      },
    });
    renderCard();

    expect(await screen.findByTestId("cartao-de-voz")).toBeInTheDocument();
    expect(screen.getByTestId("voz-catalogo-antigo")).toHaveTextContent(/The list below is from the credential's last validation — and pasting a Voice ID still works\./);
    // Existing list options remain selectable...
    const user = userEvent.setup();
    await user.click(screen.getByTestId("voz-escolher-da-lista"));
    expect(await screen.findByRole("option", { name: "pNInz6obpgDQGcFmaJgB" })).toBeInTheDocument();
    // ...and the free-text field still accepts an unknown ID.
    expect(screen.getByTestId("voz-voice-id")).toHaveValue("21m00Tcm4TlvDq8ikWAM");
  });

  it("a provider's voice rejection reaches the UI with its message", async () => {
    dublar({
      voz: {
        voiceId: "vozPropriaDoCliente123",
        vozesDisponiveis: [],
        catalogo: [{ id: "vozPropriaDoCliente123", nome: "vozPropriaDoCliente123", idioma: null }],
        catalogoVeioDoProvedor: true,
        temCredencial: true,
      },
      preview: () =>
        response(
          {
            error: {
              code: "synthesis_failed",
              message: "O provedor recusou esta voz: A voice with voice_id vozPropriaDoCliente123 was not found.",
              request_id: "req-1",
              details: { erroDoProvedor: "A voice with voice_id vozPropriaDoCliente123 was not found." },
            },
          },
          502,
        ),
    });
    renderCard();

    fireEvent.click(await screen.findByTestId("voz-ouvir-previa"));
    expect(await screen.findByTestId("voz-erro-do-provedor")).toHaveTextContent(
      "A voice with voice_id vozPropriaDoCliente123 was not found.",
    );
  });
});

describe("PainelDeProvedores — where text is processed", () => {
  const PROVIDERS_WITH_COUNTRY = [
    {
      id: "deepseek",
      rotulo: "DeepSeek",
      quandoUsar: "Barata.",
      ondePegarAChave: "https://platform.deepseek.com/api_keys",
      aceitaEndpointProprio: true,
      pais: "CN",
      fonteDoPais: {
        url: "https://cdn.deepseek.com/policies/en-US/deepseek-privacy-policy.html",
        consultadoEm: "2026-11-12",
      },
    },
    {
      id: "anthropic",
      rotulo: "Anthropic (Claude)",
      quandoUsar: "Default.",
      ondePegarAChave: "https://console.anthropic.com/settings/keys",
      aceitaEndpointProprio: false,
    // The declared headquarters comes from the catalog, with no provider-specific source, as in #4520.
      // publicou.
      pais: "US",
      fonteDoPais: null,
    },
    {
      id: "requesty",
      rotulo: "Requesty",
      quandoUsar: "Vários modelos.",
      ondePegarAChave: "https://app.requesty.ai/api-keys",
      aceitaEndpointProprio: true,
      pais: "desconhecido",
      fonteDoPais: null,
    },
  ];

  function dublarProvedores(extra: Record<string, unknown> = {}) {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        const data =
          url === "/api/v1/ai/jev"
            ? jev(false)
            : url === "/api/v1/ai/voz"
              ? { voiceId: null, vozesDisponiveis: [], temCredencial: false }
              : { ...PROVEDORES, provedores: PROVIDERS_WITH_COUNTRY, podeEditar: true, ...extra };
        return new Response(JSON.stringify({ data }), { status: 200 });
      }),
    );
  }

  it("in the default card, the selected provider shows country, source and date", async () => {
    dublarProvedores({
      padrao: { provider: "deepseek", defaultModel: "deepseek-chat" },
    });
    renderCard();

    const padrao = await screen.findByTestId("cartao-do-padrao");
    const row = within(padrao).getByTestId("onde-o-texto-e-processado");
    expect(row).toHaveAttribute("data-situacao", "declarado");
    expect(row).toHaveTextContent("China");
    expect(row).toHaveTextContent("consultada em 12/11/2026");
    expect(within(padrao).getByRole("link", { name: "source: provider policy" })).toHaveAttribute(
      "href",
      "https://cdn.deepseek.com/policies/en-US/deepseek-privacy-policy.html",
    );
  });

  it("in the point card, a provider without a country remains visible with a warning", async () => {
    // This point is for a provider that does NOT declare a country (Requesty);
    // for Anthropic, the card shows the declared headquarters from #4520.
    dublarProvedores({
      padrao: { provider: "requesty", defaultModel: null },
      pontos: [
        {
          ...PROVEDORES.pontos[0]!,
          efetivo: { ...PROVEDORES.pontos[0]!.efetivo, provider: "requesty", modelId: "auto", origem: "escolha" },
        },
      ],
    });
    renderCard();

    await screen.findByTestId("cartao-do-padrao");
    fireEvent.click(screen.getByTestId("avancado-entender"));
    const point = screen.getByTestId("ponto-sentiment_classify");
    const row = within(point).getByTestId("onde-o-texto-e-processado");
    expect(row).toHaveAttribute("data-situacao", "desconhecido");
    expect(row).toHaveTextContent("The provider doesn't declare the country; check its policy");
  });
});
