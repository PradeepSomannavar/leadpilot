import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  MANIPULATION_TASK,
  MOOD_TASK,
  HUMAN_REQUEST_TASK,
  STOP_REQUEST_TASK,
  ROUTER_TASK,
  FOLLOWUP_TASK,
} from "@/lib/ai/decision/tasks";
import { IdiomaProvider } from "@/lib/i18n/LanguageProvider";

import { JevCard, isJevReady, useJevData, type JevData } from "./JevCard";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/app/app/ai/credentials/_actions", () => ({ refreshCredentialsView: vi.fn() }));
vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), loading: vi.fn(), dismiss: vi.fn() },
}));

type Aninhado = "provedor" | "chave" | "config" | "numeros";
type Parcial = Partial<Omit<JevData, Aninhado>> & {
  [K in Aninhado]?: Partial<JevData[K]>;
};

function data(extra: Parcial = {}): JevData {
  const base: JevData = {
    provedor: {
      rotulo: "Jev (TypeSafe AI)",
      quandoUsar:
        "Doesn't talk to the customer: it makes quick, cheap decisions — like noticing if the customer is upset — usually in under a second. It works alongside your main AI.",
      ondePegarAChave: "https://console.typesafe.ai/keys",
      prefixoDaChave: "apikey_…",
    },
    chave: {
      existe: true,
      validada: true,
      credencial_id: "cred-1",
      rotulo: "Jev",
      erro_de_validacao: null,
    },
    config: { ligado: false, modo: "observacao", aceite: null },
    tarefas: [
      {
        id: "sentiment_classify",
        rotulo: "Measure the conversation's mood",
        oQueOJevFaz:
          "Detects, usually in under a second, whether the client is upset — and flags it to hand the conversation to a person.",
      },
    ],
    tem_ia_de_sempre: true,
    numeros: {
      dias: 7,
      decisoes: 0,
      custo_cents: 0,
      custo_incompleto: false,
      latencia_media_ms: null,
      reservas: 0,
      irritados: 0,
      observacao: { dias: 30, comparadas: 0, concordaram: 0 },
    },
    ultima_falha: null,
    pode_editar: true,
  };
  return {
    ...base,
    ...extra,
    provedor: { ...base.provedor, ...extra.provedor },
    chave: { ...base.chave, ...extra.chave },
    config: { ...base.config, ...extra.config },
    numeros: { ...base.numeros, ...extra.numeros },
  };
}

const reload = vi.fn(async () => {});
let apiCalls: Array<{ url: string; metodo: string; corpo: unknown }> = [];

beforeEach(() => {
  apiCalls = [];
  reload.mockClear();
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      apiCalls.push({
        url,
        metodo: init?.method ?? "GET",
        corpo: init?.body ? JSON.parse(String(init.body)) : null,
      });
      return new Response(JSON.stringify({ data: { validated_at: "2026-09-23T00:00:00Z" } }), {
        status: 200,
      });
    }),
  );
});

afterEach(() => vi.unstubAllGlobals());

function renderCard(d: JevData | null, options: { erro?: string; idioma?: string } = {}) {
  return render(
    <IdiomaProvider locale={options.idioma ?? "pt-BR"}>
      <QueryClientProvider client={new QueryClient()}>
        <JevCard dados={d} erro={options.erro ?? null} recarregar={reload} />
      </QueryClientProvider>
    </IdiomaProvider>,
  );
}

const card = () => screen.getByTestId("cartao-do-jev");

async function confirmDecide(button: HTMLElement): Promise<HTMLElement> {
  fireEvent.click(button);
  const dialog = await screen.findByRole("alertdialog");
    // Nothing has been sent before confirmation.
  expect(apiCalls.filter((c) => c.metodo === "PATCH")).toEqual([]);
  fireEvent.click(within(dialog).getByRole("button", { name: "Let Jev decide" }));
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  return dialog;
}

describe("CartaoDoJev — (1) no key", () => {
  const withoutKey = () =>
    data({ chave: { existe: false, validada: false, credencial_id: null, rotulo: null } });

  it("explains what it is and links to where operators can get and add the key", () => {
    renderCard(withoutKey());
    expect(card()).toHaveAttribute("data-estado", "sem_chave");
    expect(screen.getByText(/it makes quick, cheap decisions — like noticing if the customer is upset — usually in under a second\./)).toBeInTheDocument();
    const get = screen.getByRole("link", { name: /Get the key from TypeSafe/ });
    expect(get).toHaveAttribute("href", "https://console.typesafe.ai/keys");
    expect(get).toHaveAttribute("target", "_blank");
    expect(screen.getByRole("button", { name: "Paste the key" })).toBeInTheDocument();
    // Jev is billed separately; explain this before sending the person to TypeSafe.
    expect(screen.getByTestId("jev-como-pegar-a-chave")).toHaveTextContent(/To get the key, you create an account on TypeSafe AI and add credit:/);
  });

  it("'Add key' opens credential setup with Jev selected, not Anthropic", () => {
    renderCard(withoutKey());
    fireEvent.click(screen.getByRole("button", { name: "Paste the key" }));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByLabelText("Key")).toHaveAttribute("placeholder", "apikey_…");
    expect(screen.getByRole("link", { name: "Where to get the key" })).toHaveAttribute(
      "href",
      "https://console.typesafe.ai/keys",
    );
    // Operators reach this dialog; avoid the jargon omitted from the card.
    expect(screen.getByRole("dialog")).not.toHaveTextContent(/API key|AES|token|prompt/i);
  });

  it("explains why non-admins cannot see the add-key button", () => {
    renderCard({ ...withoutKey(), pode_editar: false });
    expect(screen.queryByRole("button", { name: "Paste the key" })).toBeNull();
    expect(screen.getByText(/Only those who administer the company can paste the key and turn on Jev\./)).toBeInTheDocument();
  });
});

describe("CartaoDoJev — (2) key failed validation", () => {
  it("explains the reason in plain language and retries through the revalidation route", async () => {
    renderCard(data({ chave: { validada: false, erro_de_validacao: "auth_failed_401" } }));
    expect(card()).toHaveAttribute("data-estado", "chave_nao_validada");
    expect(screen.getByText(/TypeSafe rejected the key\./)).toBeInTheDocument();
    // Say "Generate a new one" and link to where.
    expect(screen.getByRole("link", { name: "Get a new key on TypeSafe" })).toHaveAttribute(
      "href",
      "https://console.typesafe.ai/keys",
    );

    fireEvent.click(screen.getByRole("button", { name: "Test again" }));
    await waitFor(() => expect(reload).toHaveBeenCalled());
    expect(apiCalls).toEqual([
      { url: "/api/v1/ai/credentials/cred-1/revalidate", metodo: "POST", corpo: {} },
    ]);
  });

  it("does not treat a newly added key with no result yet as rejected", () => {
    renderCard(data({ chave: { validada: false, erro_de_validacao: null } }));
    // Do not promise this resolves automatically; point to the button.
    expect(screen.getByText(/The key is being tested\. If this message doesn’t disappear in a few seconds, click “Test again”\./)).toBeInTheDocument();
    expect(screen.queryByText(/TypeSafe rejected the key|declined/)).toBeNull();
  });

  it("keeps an untranslated code out of the message and in the title only", () => {
    renderCard(data({ chave: { validada: false, erro_de_validacao: "SyntaxError" } }));
    const checkbox = screen.getByTestId("jev-chave");
    expect(checkbox).not.toHaveTextContent("SyntaxError");
    expect(screen.getByText("Couldn't test the key. Try again in a moment.")).toHaveAttribute(
      "title",
      "SyntaxError",
    );
  });
});

describe("CartaoDoJev — (3) ready to enable", () => {
  it("lists what Jev will do and enables it only after consent is checked", async () => {
    renderCard(data());
    expect(card()).toHaveAttribute("data-estado", "pronto");
    expect(screen.getByText("Measure the conversation's mood")).toBeInTheDocument();
    expect(
      screen.getByText(/When turned on, every message the client sends goes to TypeSafe AI, in the United States, one at a time and without the rest of the conversation, for Jev to evaluate\./),
    ).toBeInTheDocument();

    const enable = screen.getByRole("button", { name: "Turn on Jev" });
    expect(enable).toBeDisabled();

    fireEvent.click(screen.getByRole("checkbox", { name: /I agree to sending each client message, one at a time and without the rest of the conversation, to TypeSafe AI, in the United States\./ }));
    expect(enable).toBeEnabled();
    fireEvent.click(enable);

    await waitFor(() => expect(reload).toHaveBeenCalled());
    expect(apiCalls).toEqual([
      { url: "/api/v1/ai/jev", metodo: "PATCH", corpo: { ligado: true, aceite_lgpd: true } },
    ]);
  });

  it("does not ask for consent again after re-enabling with saved consent", async () => {
    renderCard(
      data({
        config: { modo: "decide", aceite: { em: "2026-09-20T12:00:00Z", por: "u1" } },
      }),
    );
    expect(screen.queryByRole("checkbox")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Turn on Jev" }));
    await waitFor(() => expect(reload).toHaveBeenCalled());
    expect(apiCalls[0]?.corpo).toEqual({ ligado: true });
  });

  it("explains that Jev starts deciding alone when the usual AI is unavailable", () => {
    // Missing primary AI is explained at the top of the page, not here (see
    // the "without the usual AI, in any state" block).
    renderCard(data({ tem_ia_de_sempre: false }));
    expect(screen.getByText(/Without a main AI to measure the mood, Jev starts out deciding on its own for this task:/)).toBeInTheDocument();
  });

  it.each([
    ["com a IA de sempre", true],
    ["sem a IA de sempre", false],
  ])("sentiment disabled (%s): says it returns disabled, not what `modo` would imply", (_c, ia) => {
    renderCard(
      data({
        config: { modo: "decide", aceite: { em: "2026-09-20T12:00:00Z", por: "u1" } },
        tem_ia_de_sempre: ia,
        por_tarefa: [
          {
            id: "clima",
            ponto: "sentiment_classify",
            rotulo: "Measure the conversation's mood",
            oQueFaz: "Percebe se o cliente está irritado.",
            estado: "desligada",
            ao_ligar: "desligada",
            novo: false,
          },
        ],
      }),
    );
    expect(card()).toHaveAttribute("data-estado", "pronto");
    expect(screen.getByTestId("jev-ao-ligar-clima")).toHaveTextContent("(Paused)");
    expect(screen.getByTestId("jev-ao-ligar")).toHaveTextContent(/Paused tasks stay that way/);
    // Without the usual AI, re-enabling climate lets it decide alone. Show
    // the warning before enabling, and only in that case.
    if (ia) expect(card()).not.toHaveTextContent(/deciding on its own/);
    else expect(screen.getByTestId("jev-ao-ligar")).toHaveTextContent(/the reactivated mood check goes back to deciding on its own/);
  });

  it("shows how each task resumes without one message speaking for all of them", () => {
    renderCard(
      data({
        config: { modo: "observacao", aceite: { em: "2026-09-20T12:00:00Z", por: "u1" } },
        por_tarefa: [
          { id: "clima", ponto: "sentiment_classify", rotulo: "Measure the conversation's mood", oQueFaz: "Mede.", estado: "desligada", ao_ligar: "observando", novo: false },
          { id: "roteador", ponto: "intent_router", rotulo: "Choose which agent handles it", oQueFaz: "Escolhe.", estado: "desligada", ao_ligar: "decidindo", novo: false },
        ],
      }),
    );
    expect(screen.getByTestId("jev-ao-ligar-clima")).toHaveTextContent("(Only observes)");
    expect(screen.getByTestId("jev-ao-ligar-roteador")).toHaveTextContent("(Decides)");
    expect(screen.getByTestId("jev-ao-ligar")).toHaveTextContent(/Where it decides, the choice you made before turning it off/);
    expect(screen.getByTestId("jev-ao-ligar")).not.toHaveTextContent(/^It /);
  });
});

describe("CartaoDoJev — (4) enabled, observing", () => {
  it("shows agreement and offers to let Jev decide", async () => {
    renderCard(
      data({
        config: { ligado: true, modo: "observacao" },
        numeros: { observacao: { dias: 30, comparadas: 4, concordaram: 3 } },
      }),
    );
    expect(card()).toHaveAttribute("data-estado", "observando");
    expect(screen.getByTestId("jev-concordancia")).toHaveTextContent(/3 of 4/);

    const dialog = await confirmDecide(screen.getByRole("button", { name: "Let Jev decide" }));
    // Explain that task's concrete effect and how to return.
    expect(dialog).toHaveTextContent(MOOD_TASK.aoConfirmarDecidir);
    expect(dialog).toHaveTextContent("You can go back to only observing whenever you want.");
    await waitFor(() => expect(reload).toHaveBeenCalled());
    expect(apiCalls[0]).toEqual({ url: "/api/v1/ai/jev", metodo: "PATCH", corpo: { modo: "decide" } });
  });

  it("does not change anything when the dialog is canceled", async () => {
    renderCard(data({ config: { ligado: true, modo: "observacao" } }));
    fireEvent.click(screen.getByRole("button", { name: "Let Jev decide" }));
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(apiCalls).toEqual([]);
    expect(reload).not.toHaveBeenCalled();
  });

  it("uses the text font with tabular numerals for agreement counts", () => {
    renderCard(
      data({
        config: { ligado: true, modo: "observacao" },
        numeros: { observacao: { dias: 30, comparadas: 7, concordaram: 5 } },
      }),
    );
    const metrics = screen.getByTestId("jev-concordancia-numeros-clima");
    expect(metrics).toHaveTextContent("5 of 7");
    expect(metrics).toHaveClass("tabular-nums");
    expect(metrics).not.toHaveClass("font-mono");
  });

  it("does not invent a percentage before any comparisons exist", () => {
    renderCard(data({ config: { ligado: true, modo: "observacao" } }));
    expect(screen.getByTestId("jev-concordancia")).toHaveTextContent(
      /There are no messages measured by both yet\./,
    );
  });
});

describe("CartaoDoJev — (5) enabled, deciding", () => {
  const deciding = () =>
    data({
      config: { ligado: true, modo: "decide" },
      numeros: { decisoes: 1200, custo_cents: 0.21, latencia_media_ms: 361, reservas: 2, irritados: 7 },
    });

  /** Value displayed alongside the label in the metrics grid. */
  const numero = (label: string) => screen.getByText(label).nextElementSibling?.textContent;

  it("shows weekly metrics and enough cost precision to avoid rounding to zero", () => {
    renderCard(deciding());
    expect(card()).toHaveAttribute("data-estado", "decidindo");
    const metrics = screen.getByTestId("jev-numeros");
    expect(metrics).toHaveTextContent(/1,200/);
    // With two decimal places, $0.0021 would appear as $0.00.
    expect(within(metrics).getByText("$0.0021", { exact: true })).toBeInTheDocument();
    expect(metrics).toHaveTextContent(/0\.4 s/);
    expect(numero("Times your usual AI covered for Jev")).toBe("2");
  // Metric showing Jev's value: how many upset customers it detected.
    expect(numero("Upset clients detected")).toBe("7");
  // "Jev responses" follows the first metric; the E2E spec reads it.
    expect(metrics.querySelector("dt")).toHaveTextContent("Jev’s responses");
  });

  it("describes a validated key in plain language", () => {
    renderCard(deciding());
    expect(screen.getByTestId("jev-chave-conferida")).toHaveTextContent("Key verified with TypeSafe");
  });

  it("control: does not describe a rejected key as validated", () => {
    renderCard({ ...deciding(), chave: { ...deciding().chave, validada: false, erro_de_validacao: "auth_failed_401" } });
    expect(screen.queryByTestId("jev-chave-conferida")).toBeNull();
  });

  it("gives the decisions link a larger touch target than its text", () => {
    renderCard(deciding());
    expect(screen.getByRole("link", { name: /See Jev’s decisions/ }).className).toMatch(/\binline-block\b.*\bpy-1\b/);
  });

  it("sizes the metrics grid to the card rather than the screen", () => {
    renderCard(deciding());
    const classes = screen.getByTestId("jev-numeros").className.split(/\s+/);
    expect(classes.filter((c) => /grid-cols-/.test(c))).toEqual([
      "grid-cols-[repeat(auto-fit,minmax(9rem,1fr))]",
    ]);
  });

  it("links to Jev's filtered decisions in Runs", () => {
    renderCard(deciding());
    expect(screen.getByRole("link", { name: /See Jev’s decisions/ })).toHaveAttribute(
      "href",
      "/app/ai/runs?provider=typesafe",
    );
  });

  it("disables Jev and returns it to observe-only mode", async () => {
    renderCard(deciding());
    fireEvent.click(screen.getByRole("button", { name: "Turn off" }));
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole("button", { name: "Go back to only observing" }));
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(2));
    expect(apiCalls.map((c) => c.corpo)).toEqual([{ ligado: false }, { modo: "observacao" }]);
  });

  it("shows what to do for the latest failure instead of its code", () => {
    renderCard({
      ...deciding(),
      ultima_falha: { motivo: "jev_sem_credito", em: "2026-09-22T10:00:00Z" },
    });
    expect(screen.getByTestId("jev-ultima-falha")).toHaveTextContent(/TypeSafe declined Jev's request, usually due to depleted credit\./);
    expect(screen.getByTestId("jev-ultima-falha")).not.toHaveTextContent("jev_sem_credito");
  });

  it("identifies the task for the latest failure; rejected-question circuit breakers are per task", () => {
    renderCard({
      ...deciding(),
      ultima_falha: { motivo: "jev_contrato_invalido", em: "2026-09-22T10:00:00Z", tarefa: "Choose which agent handles it" },
    });
    expect(screen.getByTestId("jev-ultima-falha")).toHaveTextContent(/Last failure — Choose which agent handles it/);
  });

  it("shows when a key becomes invalid while Jev is enabled, with a test action", () => {
    renderCard({ ...deciding(), chave: { ...deciding().chave, validada: false } });
    expect(screen.getByRole("button", { name: "Test again" })).toBeInTheDocument();
  });

  it("shows a 'Stopped' badge, never 'Deciding,' when enabled with a rejected key", () => {
  // The worker only uses validated keys; Jev measures nothing with this one.
    renderCard({
      ...deciding(),
      chave: { ...deciding().chave, validada: false, erro_de_validacao: "auth_failed_401" },
    });
    expect(card()).toHaveAttribute("data-estado", "parado");
    expect(screen.getByText("Stopped")).toBeInTheDocument();
    expect(screen.queryByText("Deciding")).toBeNull();
    expect(screen.queryByText(/Jev measures first/i)).toBeNull();
    expect(screen.getByText(/On, but stopped:/)).toBeInTheDocument();
  });

  it("shows a dash and partial-total notice when cost is unknown", () => {
    renderCard({
      ...deciding(),
      numeros: { ...deciding().numeros, custo_cents: null, custo_incompleto: true },
    });
    expect(within(screen.getByTestId("jev-numeros")).queryByText("$0.00", { exact: true })).toBeNull();
    expect(screen.getByTestId("jev-custo-parcial")).toBeInTheDocument();
  });

  it("does not pretend to measure when enabled without an active key (disabled in Credentials)", () => {
    renderCard({
      ...deciding(),
      chave: { existe: false, validada: false, credencial_id: null, rotulo: null, erro_de_validacao: null },
    });
    expect(screen.getByTestId("jev-chave")).toHaveTextContent(/Jev is turned on, but without an active key:/);
    expect(screen.queryByRole("button", { name: "Test again" })).toBeNull();
  });
});

describe("CartaoDoJev — (6) without the usual AI", () => {
  it("explains that Jev decides alone and does not offer a mode selector", () => {
    renderCard(data({ config: { ligado: true, modo: "observacao" }, tem_ia_de_sempre: false }));
    expect(card()).toHaveAttribute("data-estado", "sozinho");
    expect(screen.getByText(/Deciding alone on mood — the company doesn’t yet have a main AI that measures mood, so Jev measures without a backup\./)).toBeInTheDocument();
  // The page top already reports missing primary AI. Repeating it here while
  // Jev works looked like a Jev error (observed in use).
    expect(card()).not.toHaveTextContent(/your main AI['’]s key is missing/);
    expect(screen.queryByRole("button", { name: "Let Jev decide" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Go back to only observing" })).toBeNull();
    expect(screen.getByRole("button", { name: "Turn off" })).toBeInTheDocument();
  });
});

describe("CartaoDoJev — without regular AI, in any state", () => {
  it.each([
    ["pronto", data({ tem_ia_de_sempre: false })],
    [
      "parado",
      data({
        config: { ligado: true, modo: "decide" },
        tem_ia_de_sempre: false,
        chave: { validada: false, erro_de_validacao: "auth_failed_401" },
      }),
    ],
    ["sozinho", data({ config: { ligado: true, modo: "decide" }, tem_ia_de_sempre: false })],
  ])("%s: neither the repeated notice nor the fallback zero that never changes", (state, d) => {
    renderCard(d);
    expect(card()).toHaveAttribute("data-estado", state);
    expect(card()).not.toHaveTextContent(/your main AI['’]s key is missing/);
    expect(screen.queryByText("Times your usual AI covered for Jev")).toBeNull();
  });
});

describe("CartaoDoJev — read access and language", () => {
  it("non-administrators see the state without change buttons", () => {
    renderCard({ ...data({ config: { ligado: true, modo: "decide" } }), pode_editar: false });
    expect(screen.queryByRole("button", { name: "Turn off" })).toBeNull();
    expect(screen.getByTestId("jev-numeros")).toBeInTheDocument();
  });

  it("a loading failure becomes a notice with 'Tentar de novo' instead of disappearing", () => {
    renderCard(null, { erro: "sem permissão" });
    expect(screen.getByText("sem permissão")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(reload).toHaveBeenCalled();
  });

  it("falls back to English for a legacy Spanish locale", () => {
    renderCard(data({ config: { ligado: true, modo: "decide" } }), { idioma: "es" });
    expect(screen.getByRole("heading", { name: "Jev — quick decisions" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Turn off" })).toBeInTheDocument();
  });
});

describe("jevNoPonto — the point card row", () => {
  it("appears only at the point served by Jev and while Jev is enabled", () => {
    expect(isJevReady(data(), "sentiment_classify")).toBeNull();
    expect(isJevReady(null, "sentiment_classify")).toBeNull();
    const enabled = data({ config: { ligado: true } });
    expect(isJevReady(enabled, "stage_classify")).toBeNull();
    expect(isJevReady(enabled, "sentiment_classify")).toBe("observacao");
    expect(isJevReady(data({ config: { ligado: true, modo: "decide" } }), "sentiment_classify")).toEqual({
      decide: MOOD_TASK.aoDecidirNoPonto,
    });
    expect(
      isJevReady(data({ config: { ligado: true }, tem_ia_de_sempre: false }), "sentiment_classify"),
    ).toBe("sozinho");
  // Stopped (key has not passed validation): do not say Jev measures this point.
    expect(isJevReady(data({ config: { ligado: true }, chave: { validada: false } }), "sentiment_classify")).toBeNull();
  });
});

describe("useDadosDoJev — network failure", () => {
  it("shows the app's English message for legacy pt-BR instead of the raw browser error", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("Failed to fetch");
      }),
    );
    const { result } = renderHook(() => useJevData(), {
      wrapper: ({ children }) => <IdiomaProvider locale="pt-BR">{children}</IdiomaProvider>,
    });
    await waitFor(() => expect(result.current.erro).not.toBeNull());
    expect(result.current.erro).toBe("Couldn't reach the server. Check your internet connection and try again.");
  });
});

describe("CartaoDoJev — per task", () => {
  const CLIMATE = {
    id: "clima",
    ponto: "sentiment_classify",
    rotulo: "Measure the conversation's mood",
    oQueFaz: "Percebe se o cliente está irritado.",
    novo: false,
  } as const;
  /** A task the route does not return yet; the card renders what it receives. */
  const NEW_TASK = {
    id: "manipulacao",
    ponto: "jailbreak_detect",
    rotulo: "Perceber manipulação",
    oQueFaz: "Percebe quem tenta enganar o agente.",
    estado: "observando",
    novo: true,
  } as const;

  it("a response without `por_tarefa` (the previous image) shows sentiment in one line based on `modo`", () => {
    renderCard(data({ config: { ligado: true, modo: "decide" } }));
    expect(card()).toHaveAttribute("data-estado", "decidindo");
    expect(screen.getByTestId("jev-tarefa-clima")).toHaveAttribute("data-estado", "decidindo");
  });

  it("each task has its own row, state, New badge and button", async () => {
    renderCard(
      data({
        config: { ligado: true, modo: "decide" },
        por_tarefa: [{ ...CLIMATE, estado: "decidindo" }, NEW_TASK],
      }),
    );
    expect(card()).toHaveAttribute("data-estado", "decidindo");
    const newKey = screen.getByTestId("jev-tarefa-manipulacao");
    expect(newKey).toHaveAttribute("data-estado", "observando");
    expect(newKey).toHaveTextContent("New");
  // The badge explains its meaning instead of adding permanent noise.
    expect(screen.getByTestId("jev-nova-manipulacao")).toHaveTextContent(/nothing changes for the client until you let Jev decide\./);
    expect(screen.getByTestId("jev-tarefa-clima")).not.toHaveTextContent("New");

  // Letting the new task decide is not the same as letting climate decide (which already does).
    await confirmDecide(screen.getByRole("button", { name: "Let Jev decide" }));
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
  // Returning to observe-only needs no confirmation; it removes Jev from the customer's path.
    fireEvent.click(screen.getByRole("button", { name: "Go back to only observing" }));
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(2));
    expect(apiCalls.map((c) => c.corpo)).toEqual([
      { tarefa: "manipulacao", estado: "decidindo" },
  // Climate still uses `modo`, which is also understood by the previous image.
      { modo: "observacao" },
    ]);
  });

  /** The dialog explains what changes for each task; deciding climate is not deciding routing. */
  it.each([
    [MOOD_TASK, { modo: "decide" }],
    [MANIPULATION_TASK, { tarefa: "manipulacao", estado: "decidindo" }],
    [ROUTER_TASK, { tarefa: "roteador", estado: "decidindo" }],
  ])("the $id dialog explains its effect before changing it", async (task, body) => {
    renderCard(
      data({
        config: { ligado: true, modo: "observacao" },
        por_tarefa: [
          { id: task.id, ponto: task.ponto, rotulo: task.rotulo, oQueFaz: task.oQueFaz, estado: "observando", novo: false },
        ],
      }),
    );
    const dialog = await confirmDecide(screen.getByRole("button", { name: "Let Jev decide" }));
    expect(dialog).toHaveAttribute("data-tarefa", task.id);
    expect(dialog).toHaveTextContent(task.rotulo);
    expect(dialog).toHaveTextContent(task.aoConfirmarDecidir);
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    expect(apiCalls.map((c) => c.corpo)).toEqual([body]);
  });

  it("'Manter só observando' saves the current state — and the 'Nova' badge disappears without changing anything", async () => {
    renderCard(data({ config: { ligado: true, modo: "observacao" }, por_tarefa: [{ ...CLIMATE, estado: "observando" }, NEW_TASK] }));
    fireEvent.click(within(screen.getByTestId("jev-tarefa-manipulacao")).getByRole("button", { name: "Keep only observing" }));
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    expect(apiCalls.map((c) => c.corpo)).toEqual([{ tarefa: "manipulacao", estado: "observando" }]);
  // Only the new task has the button.
    expect(within(screen.getByTestId("jev-tarefa-clima")).queryByRole("button", { name: "Keep only observing" })).toBeNull();
  });

  it.each([
    ["com a IA de sempre", true],
    ["sem a IA de sempre", false],
  ])("disabled task (%s): the card says paused without agreement and offers to resume observing", async (_c, ia) => {
    renderCard(
      data({
        config: { ligado: true, modo: "decide" },
        tem_ia_de_sempre: ia,
        por_tarefa: [{ ...CLIMATE, estado: "desligada" }],
      }),
    );
    expect(card()).toHaveAttribute("data-estado", "em_pausa");
  // Use "paused," the verb already used by each row ("Paused").
    expect(card()).toHaveTextContent("On, but with all tasks paused:");
    expect(screen.getByTestId("jev-tarefa-clima")).toHaveAttribute("data-estado", "desligada");
    expect(screen.queryByRole("button", { name: "Let Jev decide" })).toBeNull();
    expect(screen.queryByTestId("jev-concordancia")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Turn back on" }));
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    expect(apiCalls.map((c) => c.corpo)).toEqual([{ modo: "observacao" }]);
  });

  it("a disabled task does not erase the overall state of running tasks", () => {
    renderCard(
      data({
        config: { ligado: true, modo: "observacao" },
        por_tarefa: [{ ...CLIMATE, estado: "desligada" }, NEW_TASK],
      }),
    );
    expect(card()).toHaveAttribute("data-estado", "observando");
    expect(screen.getByTestId("jev-tarefa-manipulacao")).toHaveAttribute("data-estado", "observando");
  });

  it("renders the English task badge for a legacy Spanish locale", () => {
    renderCard(data({ config: { ligado: true, modo: "observacao" }, por_tarefa: [{ ...CLIMATE, estado: "observando" }] }), {
      idioma: "es",
    });
    expect(screen.getByTestId("jev-tarefa-clima")).toHaveTextContent("Only observes");
  });

  it("jevNoPonto follows the task state at that point", () => {
    const d = (state: "observando" | "decidindo" | "desligada") =>
      data({ config: { ligado: true, modo: "decide" }, por_tarefa: [{ ...CLIMATE, estado: state }] });
    expect(isJevReady(d("desligada"), "sentiment_classify")).toBeNull();
    expect(isJevReady(d("observando"), "sentiment_classify")).toBe("observacao");
    expect(isJevReady(d("decidindo"), "sentiment_classify")).toEqual({ decide: MOOD_TASK.aoDecidirNoPonto });
  // Only climate decides without the usual AI (DEC-012 #5), not the new task.
    const withoutAi = data({ config: { ligado: true }, tem_ia_de_sempre: false, por_tarefa: [NEW_TASK] });
    expect(isJevReady(withoutAi, "jailbreak_detect")).toBe("observacao");
  });

  it("jevNoPonto: manipulation decisions ADD to the point model — it still decides rather than becoming a fallback", () => {
    const d = data({ config: { ligado: true }, por_tarefa: [{ ...NEW_TASK, estado: "decidindo" }] });
    expect(isJevReady(d, "jailbreak_detect")).toEqual({ decide: MANIPULATION_TASK.aoDecidirNoPonto });
    expect(MANIPULATION_TASK.aoDecidirNoPonto).not.toMatch(/\b(?:backup|fallback|standby)\b/i);
  });

  it("a deciding router says regular AI is still consulted and Jev cannot choose without it", () => {
    const ROUTER = {
      id: "roteador",
      ponto: "intent_router",
      rotulo: "Choose which agent handles it",
      oQueFaz: "Escolhe o agente.",
      estado: "decidindo",
      novo: false,
    } as const;
    const d = data({ config: { ligado: true, modo: "decide" }, por_tarefa: [{ ...CLIMATE, estado: "decidindo" }, ROUTER] });
    renderCard(d);
    const row = screen.getByTestId("jev-decide-roteador");
    expect(row).not.toHaveTextContent(/measures first|only steps in if it doesn’t respond/);
    expect(row).toHaveTextContent(/Your usual AI keeps being asked on every message, at the same time as Jev, and keeps costing:/);
    expect(row).toHaveTextContent(/Without your usual AI’s response, the previous agent or the router’s “Fallback agent” counts — never Jev alone\./);
    expect(isJevReady(d, "intent_router")).toEqual({ decide: ROUTER_TASK.aoDecidirNoPonto });
    expect(ROUTER_TASK.aoDecidirNoPonto).not.toMatch(/measures first/);
  });

  it("the new task shows its own agreement (from jev_observacoes), and sentiment shows its own", () => {
    renderCard(
      data({
        config: { ligado: true, modo: "observacao" },
        numeros: { observacao: { dias: 30, comparadas: 10, concordaram: 9 } },
        por_tarefa: [
          { ...CLIMATE, estado: "observando", observacao: { dias: 30, comparadas: 10, concordaram: 9 } },
          { ...NEW_TASK, observacao: { dias: 30, comparadas: 4, concordaram: 3 } },
        ],
      }),
    );
    expect(screen.getByTestId("jev-concordancia")).toHaveTextContent(/9 of 10/);
    const newTask = screen.getByTestId("jev-concordancia-manipulacao");
  // Say WHAT the two agreed on—the alert level.
    expect(newTask).toHaveTextContent(/gave the same alert \(none, mild, or strong\) in 3 of 4 messages/);
  // The human-handoff message belongs only to climate.
    expect(newTask).not.toHaveTextContent(/would call, or not, a person to the conversation/);
  });

  it("sentiment at the sample limit says the calculation uses only the latest observations", () => {
    renderCard(
      data({
        config: { ligado: true, modo: "observacao" },
        por_tarefa: [{ ...CLIMATE, estado: "observando", observacao: { dias: 30, comparadas: 500, concordaram: 480, teto_da_amostra: 500 } }],
      }),
    );
    expect(screen.getByTestId("jev-concordancia")).toHaveTextContent(/480 of 500 .* The calculation uses only the 500 most recent messages of the period/);
  });

  it("manipulation shows how often only Jev would raise the strong alert — what deciding changes for it", () => {
    renderCard(
      data({
        config: { ligado: true, modo: "observacao" },
        por_tarefa: [{ ...NEW_TASK, observacao: { dias: 30, comparadas: 40, concordaram: 39, so_o_jev_alto: 1 } }],
      }),
    );
    expect(screen.getByTestId("jev-concordancia-manipulacao")).toHaveTextContent(/Only Jev would give the strong alert in 1 of them/);
  });

  describe("cascading tasks", () => {
    const HUMAN = {
      id: "humano",
      ponto: null,
      rotulo: HUMAN_REQUEST_TASK.rotulo,
      oQueFaz: HUMAN_REQUEST_TASK.oQueFaz,
      estado: "observando",
      novo: true,
      observacao: null,
    } as const;
    const conversation = (n: number) => ({ href: `/app/inbox/c-${n}`, em: `2026-09-2${n}T14:3${n}:00.000Z` });

    it("one message: singular with the conversation link — and no agreement", () => {
      renderCard(
        data({
          config: { ligado: true, modo: "observacao" },
          por_tarefa: [{ ...HUMAN, percebidos: { dias: 30, mensagens: 1, conversas: [conversation(1)] } }],
        }),
      );
      const frase = screen.getByTestId("jev-percebidos-humano");
      expect(frase).toHaveTextContent(
        "In the last 30 days, Jev detected 1 message asking to talk to a person in which today's rule didn't recognize the request.",
      );
      const links = within(screen.getByTestId("jev-percebidos-conversas-humano")).getAllByRole("link");
      expect(links.map((l) => l.getAttribute("href"))).toEqual(["/app/inbox/c-1"]);
      expect(links[0]).toHaveAccessibleName(/^Open the conversation for the request from/);
      expect(screen.queryByTestId("jev-concordancia-humano")).toBeNull();
    });

    it("multiple messages: plural with one link per conversation; none: a separate sentence without counts or links", () => {
      const { unmount } = renderCard(
        data({
          config: { ligado: true, modo: "observacao" },
          por_tarefa: [
            { ...HUMAN, percebidos: { dias: 30, mensagens: 7, conversas: [conversation(1), conversation(2), conversation(3)] } },
            {
              ...HUMAN,
              id: "opt_out",
              rotulo: STOP_REQUEST_TASK.rotulo,
              oQueFaz: STOP_REQUEST_TASK.oQueFaz,
              percebidos: { dias: 30, mensagens: 0, conversas: [] },
            },
          ],
        }),
      );
      expect(screen.getByTestId("jev-percebidos-humano")).toHaveTextContent(
        "In the last 30 days, Jev detected 7 messages asking to talk to a person in which today's rule didn't recognize the request.",
      );
      expect(within(screen.getByTestId("jev-percebidos-conversas-humano")).getAllByRole("link")).toHaveLength(3);
  // Zero does not mean "detected 0"; that looked like a bug and needs different copy.
      const none = screen.getByTestId("jev-percebidos-opt_out");
      expect(none).toHaveTextContent(
        "In the last 30 days, Jev hasn't yet detected any message asking to stop receiving messages in which today's rule didn't recognize the request.",
      );
      expect(none).not.toHaveTextContent(/\b0\b/);
      expect(screen.queryByTestId("jev-percebidos-conversas-opt_out")).toBeNull();
      unmount();
    });

    it("observing: the button is 'Avisar a equipe', never 'Deixar o Jev decidir' — with pause and keep options", () => {
      renderCard(
        data({
          config: { ligado: true, modo: "observacao" },
          por_tarefa: [
            { ...CLIMATE, estado: "observando" },
            { ...HUMAN, percebidos: { dias: 30, mensagens: 0, conversas: [] } },
          ],
        }),
      );
      const row = within(screen.getByTestId("jev-tarefa-humano"));
      expect(row.queryByRole("button", { name: "Let Jev decide" })).toBeNull();
      expect(row.getByRole("button", { name: "Notify the team" })).toBeInTheDocument();
      expect(row.getByRole("button", { name: "Pause this task" })).toBeInTheDocument();
      expect(row.getByRole("button", { name: "Keep only observing" })).toBeInTheDocument();
  // The new task explains the badge without promising it makes decisions.
      expect(screen.getByTestId("jev-nova-humano")).toHaveTextContent(
        "Started on its own, only observing: nothing changes until you ask Jev to notify the team.",
      );
  // Control: climate decides on the same screen.
      expect(
        within(screen.getByTestId("jev-tarefa-clima")).getByRole("button", { name: "Let Jev decide" }),
      ).toBeInTheDocument();
    });

    it.each([
      ["humano", HUMAN_REQUEST_TASK],
      ["opt_out", STOP_REQUEST_TASK],
    ] as const)("%s: 'Avisar a equipe' asks for confirmation with the effect — only the dialog saves", async (id, registry) => {
      renderCard(
        data({
          config: { ligado: true, modo: "observacao" },
          por_tarefa: [{ ...HUMAN, id, rotulo: registry.rotulo, oQueFaz: registry.oQueFaz }],
        }),
      );
      fireEvent.click(within(screen.getByTestId(`jev-tarefa-${id}`)).getByRole("button", { name: "Notify the team" }));
      const dialog = await screen.findByRole("alertdialog");
      expect(dialog).toHaveAttribute("data-tarefa", id);
      expect(within(dialog).getByRole("heading")).toHaveTextContent("Notify the team?");
      expect(dialog).toHaveTextContent(registry.aoConfirmarDecidir);
      expect(dialog).not.toHaveTextContent("Let Jev decide");
      expect(apiCalls.filter((c) => c.metodo === "PATCH")).toEqual([]);
      fireEvent.click(within(dialog).getByRole("button", { name: "Notify the team" }));
      await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
      expect(apiCalls.filter((c) => c.metodo === "PATCH").map((c) => c.corpo)).toEqual([{ tarefa: id, estado: "decidindo" }]);
    });

    it("notifying: the badge says 'Avisa a equipe', the sentence explains the effect, and observing can be restored", () => {
      renderCard(
        data({
          config: { ligado: true, modo: "observacao" },
          por_tarefa: [{ ...HUMAN, estado: "decidindo", novo: false, percebidos: { dias: 30, mensagens: 0, conversas: [] } }],
        }),
      );
      const row = screen.getByTestId("jev-tarefa-humano");
      expect(row).toHaveAttribute("data-estado", "decidindo");
      expect(row).toHaveTextContent("Notifies the team");
      expect(row).not.toHaveTextContent(/\bDecides\b/);
      expect(screen.getByTestId("jev-decide-humano")).toHaveTextContent(HUMAN_REQUEST_TASK.aoDecidir);
      expect(within(row).getByRole("button", { name: "Go back to only observing" })).toBeInTheDocument();
    });

    it.each([
      [
        "alongside mood observation",
        [{ ...CLIMATE, estado: "observando" }],
        "Observing — where Jev compares, your usual AI still decides: compare the two before letting Jev decide. For client requests, it counts the messages in which today's rule didn't recognize the request, and notifies the team.",
      ],
      [
        "the request task alone",
        [],
        "Observing — Jev counts the messages in which the client makes a request that today's rule didn't recognize, and notifies the team in the Notification center. It decides nothing in the conversation.",
      ],
    ] as const)("while notifying the team for %s, the card says Jev observes rather than decides", (_caseTask, others, explanation) => {
      renderCard(
        data({
          config: { ligado: true, modo: "observacao" },
          por_tarefa: [...others, { ...HUMAN, estado: "decidindo", novo: false, percebidos: { dias: 30, mensagens: 0, conversas: [] } }],
        }),
      );
      expect(card()).toHaveAttribute("data-estado", "observando");
      expect(card()).not.toHaveTextContent(/Decides partly|Partly deciding|Deciding in part|\bDeciding\b|\bDecides\b/);
      expect(screen.getByTestId("jev-tarefas").previousElementSibling?.textContent).toBe(explanation);
      expect(screen.getByTestId("jev-tarefa-humano")).toHaveTextContent("Notifies the team");
    });

    const PARAR = { ...HUMAN, id: "opt_out", rotulo: STOP_REQUEST_TASK.rotulo, oQueFaz: STOP_REQUEST_TASK.oQueFaz };
    const requests = (human: "observando" | "decidindo", parar: "observando" | "decidindo" = "observando") => [
      { ...HUMAN, estado: human, novo: false },
      { ...PARAR, estado: parar, novo: false },
    ];
    const frase = () => screen.getByTestId("jev-tarefas").previousElementSibling?.textContent ?? "";
    it.each([
      [
        "só os pedidos, observando",
        { ia: true, tarefas: [{ ...CLIMATE, estado: "desligada" }, ...requests("observando")] },
        "observando",
        "Observing — Jev only counts the messages in which the client makes a request that today's rule didn't recognize. Nothing changes in the conversation.",
      ],
      [
        "só os pedidos, um avisando a equipe",
        { ia: true, tarefas: [{ ...CLIMATE, estado: "desligada" }, ...requests("decidindo")] },
        "observando",
        "Observing — Jev counts the messages in which the client makes a request that today's rule didn't recognize, and notifies the team in the Notification center. It decides nothing in the conversation.",
      ],
      [
        "só os pedidos, e sem a IA de sempre",
        { ia: false, tarefas: [{ ...CLIMATE, estado: "desligada" }, ...requests("observando", "decidindo")] },
        "observando",
        "Observing — Jev counts the messages in which the client makes a request that today's rule didn't recognize, and notifies the team in the Notification center. It decides nothing in the conversation.",
      ],
      [
        "o clima observando e os pedidos observando",
        { ia: true, tarefas: [{ ...CLIMATE, estado: "observando" }, ...requests("observando")] },
        "observando",
        "Observing — where Jev compares, your usual AI still decides: compare the two before letting Jev decide. For client requests, it only counts the messages in which today's rule didn't recognize the request.",
      ],
      [
        "o clima observando e um pedido avisando",
        { ia: true, tarefas: [{ ...CLIMATE, estado: "observando" }, ...requests("decidindo")] },
        "observando",
        "Observing — where Jev compares, your usual AI still decides: compare the two before letting Jev decide. For client requests, it counts the messages in which today's rule didn't recognize the request, and notifies the team.",
      ],
      [
        "o clima decidindo e um pedido avisando",
        { ia: true, tarefas: [{ ...CLIMATE, estado: "decidindo" }, ...requests("decidindo")] },
        "decidindo",
        "Partly deciding — each task below says whether Jev decides, only observes, or notifies the team in it.",
      ],
      [
        "o clima decidindo e os pedidos só observando (controle)",
        { ia: true, tarefas: [{ ...CLIMATE, estado: "decidindo" }, ...requests("observando")] },
        "decidindo",
        "Deciding in part — each task below says whether Jev decides or only observes in it.",
      ],
      [
        "só o clima, observando (controle: a frase de sempre)",
        { ia: true, tarefas: [{ ...CLIMATE, estado: "observando" }] },
        "observando",
        "Observing — your usual AI still decides. Compare the two before letting Jev decide.",
      ],
    ] as const)("the card sentence with %s describes what actually runs", (caseTask, c, state, expected) => {
      renderCard(data({ config: { ligado: true, modo: "observacao" }, tem_ia_de_sempre: c.ia, por_tarefa: [...c.tarefas] }));
      expect(card()).toHaveAttribute("data-estado", state);
      expect(frase()).toBe(expected);
    });

    it("with sentiment deciding, the notifying request task counts as the non-deciding part (control)", () => {
      renderCard(
        data({
          config: { ligado: true, modo: "decide" },
          por_tarefa: [
            { ...CLIMATE, estado: "decidindo" },
            { ...HUMAN, estado: "decidindo", novo: false, percebidos: { dias: 30, mensagens: 0, conversas: [] } },
          ],
        }),
      );
      expect(card()).toHaveAttribute("data-estado", "decidindo");
      expect(card()).toHaveTextContent("Decides partly");
    });

    it("before enabling, team notification is not 'Onde ele decide'", () => {
      renderCard(
        data({
          por_tarefa: [
            { ...CLIMATE, estado: "observando", ao_ligar: "observando" },
            { ...HUMAN, estado: "decidindo", ao_ligar: "decidindo", novo: false },
          ],
        }),
      );
      expect(screen.getByTestId("jev-ao-ligar-humano")).toHaveTextContent("(Notifies the team)");
      expect(screen.getByTestId("jev-ao-ligar")).not.toHaveTextContent(/Where it decides/);
      expect(screen.getByTestId("jev-ao-ligar")).toHaveTextContent(/Where it only observes/);
    });

    it.each([
      ["ninguem_no_ar", /no automated agent is live — Jev is only asked where an agent would reply/, true],
      ["externo", /this company's conversations are run by an outside system/, false],
    ] as const)("without automatic service (%s): 'Não roda' with the reason, without counting or notifying", (motivo, frase, withLink) => {
      renderCard(
        data({
          config: { ligado: true, modo: "observacao" },
          por_tarefa: [
            { ...CLIMATE, estado: "observando" },
            { ...HUMAN, sem_atendente: motivo, percebidos: { dias: 30, mensagens: 0, conversas: [] } },
          ],
        }),
      );
      const row = screen.getByTestId("jev-tarefa-humano");
      expect(row).toHaveTextContent("Doesn't run");
      expect(row).not.toHaveTextContent("Only observes");
      const why = screen.getByTestId("jev-sem-atendente-humano");
      expect(why).toHaveTextContent(frase);
      expect(within(why).queryAllByRole("link").map((l) => l.getAttribute("href"))).toEqual(withLink ? ["/app/ai/agents"] : []);
  // Omit running-only details: count, "started observing," and notification copy.
      expect(screen.queryByTestId("jev-percebidos-humano")).toBeNull();
      expect(screen.queryByTestId("jev-nova-humano")).toBeNull();
      expect(within(row).queryByRole("button", { name: "Notify the team" })).toBeNull();
  // When stopped it observes nothing; "Keep observing" would promise the opposite.
      expect(within(row).queryByRole("button", { name: "Keep only observing" })).toBeNull();
      expect(within(row).getByRole("button", { name: "Pause this task" })).toBeInTheDocument();
  // Exclude the stopped task from the card message; only climate runs.
      expect(screen.getByTestId("jev-tarefas").previousElementSibling).toHaveTextContent(
        "Observing — your usual AI still decides. Compare the two before letting Jev decide.",
      );
    });

    it("without automatic service and with only request tasks enabled, the card says nothing is running", () => {
      renderCard(
        data({
          config: { ligado: true, modo: "observacao" },
          por_tarefa: [
            { ...CLIMATE, estado: "desligada" },
            { ...HUMAN, sem_atendente: "ninguem_no_ar" },
            { ...HUMAN, id: "opt_out", rotulo: STOP_REQUEST_TASK.rotulo, sem_atendente: "ninguem_no_ar" },
          ],
        }),
      );
      expect(card()).toHaveAttribute("data-estado", "em_pausa");
      expect(card()).toHaveTextContent(/On, but no task is running right now:/);
    });

    it("control: with someone handling service, the same task observes, counts and offers notification", () => {
      renderCard(
        data({
          config: { ligado: true, modo: "observacao" },
          por_tarefa: [{ ...HUMAN, sem_atendente: null, percebidos: { dias: 30, mensagens: 0, conversas: [] } }],
        }),
      );
      const row = screen.getByTestId("jev-tarefa-humano");
      expect(row).toHaveTextContent("Only observes");
      expect(screen.queryByTestId("jev-sem-atendente-humano")).toBeNull();
      expect(screen.getByTestId("jev-percebidos-humano")).toBeInTheDocument();
      expect(screen.getByTestId("jev-nova-humano")).toBeInTheDocument();
      expect(within(row).getByRole("button", { name: "Notify the team" })).toBeInTheDocument();
    });

    const BEFORE_OBSERVE = "Where it only observes, your usual AI keeps deciding, and you compare the two before letting Jev decide.";
    const BEFORE_DECIDE =
      "Where it decides, the choice you made before turning it off counts; where it only observes, your usual AI keeps deciding, and you compare the two before letting Jev decide.";
    const REQUESTS_OBSERVE = "For client requests, Jev only counts the messages in which today's rule didn't recognize the request — nothing changes in the conversation.";
    const REQUESTS_NOTIFY =
      "For client requests, Jev counts the messages in which today's rule didn't recognize the request and notifies the team in the Notification center — it decides nothing in the conversation.";
    const REENABLE = "Paused tasks stay that way: after turning on Jev, turn them back on in the list that appears here.";
    const ENABLED_WITHOUT_AI = "Without a main AI, the reactivated mood check goes back to deciding on its own: there's no one to compare with and no one to cover for a Jev failure.";
    type OnEnable = "observando" | "decidindo" | "desligada";
    const onEnable = (climateTask: OnEnable, human: OnEnable, parar: OnEnable, extra: { semAtendente?: boolean } = {}) => [
      { ...CLIMATE, estado: climateTask, ao_ligar: climateTask },
      { ...HUMAN, estado: human, ao_ligar: human, novo: false, ...(extra.semAtendente ? { sem_atendente: "ninguem_no_ar" as const } : {}) },
      { ...PARAR, estado: parar, ao_ligar: parar, novo: false, ...(extra.semAtendente ? { sem_atendente: "ninguem_no_ar" as const } : {}) },
    ];
    it.each([
      ["só os pedidos, observando (o clima pausado)", true, onEnable("desligada", "observando", "observando"), [REQUESTS_OBSERVE, REENABLE]],
      ["só os pedidos, um avisando", true, onEnable("desligada", "decidindo", "observando"), [REQUESTS_NOTIFY, REENABLE]],
      ["só os pedidos, sem a IA de sempre", false, onEnable("desligada", "observando", "observando"), [REQUESTS_OBSERVE, REENABLE, ENABLED_WITHOUT_AI]],
      ["o clima observando e os pedidos observando", true, onEnable("observando", "observando", "observando"), [BEFORE_OBSERVE, REQUESTS_OBSERVE]],
      ["o clima decidindo e um pedido avisando", true, onEnable("decidindo", "observando", "decidindo"), [BEFORE_DECIDE, REQUESTS_NOTIFY]],
      ["o clima observando e os pedidos sem quem atenda", true, onEnable("observando", "observando", "decidindo", { semAtendente: true }), [BEFORE_OBSERVE]],
    ] as const)("before enabling, with %s, the sentence explains what will run", (caseTask, ia, tasks, messages) => {
      renderCard(data({ tem_ia_de_sempre: ia, por_tarefa: [...tasks] }));
      const text = screen.getByTestId("jev-ao-ligar").textContent?.replace(/\s+/g, " ").trim() ?? "";
      expect(text).toBe(messages.join(" "));
    });

    it("before enabling, a request task that will not run explains why — one that will run does not (control)", () => {
      renderCard(data({ por_tarefa: [...onEnable("observando", "observando", "observando", { semAtendente: true })] }));
      expect(screen.getByTestId("jev-ao-ligar-humano")).toHaveTextContent("(Doesn't run)");
      expect(screen.getByTestId("jev-ao-ligar-sem-atendente-humano")).toHaveTextContent(
        /no automated agent is live — Jev is only asked where an agent would reply/,
      );
      expect(screen.queryByTestId("jev-ao-ligar-sem-atendente-clima")).toBeNull();
      cleanup();
      renderCard(data({ por_tarefa: [...onEnable("observando", "observando", "observando")] }));
      expect(screen.queryByTestId("jev-ao-ligar-sem-atendente-humano")).toBeNull();
    });

    it("before enabling, only sentiment observing: the regular sentence without the request-task sentence (control)", () => {
      renderCard(data({ por_tarefa: [{ ...CLIMATE, estado: "observando", ao_ligar: "observando" }] }));
      expect(screen.getByTestId("jev-ao-ligar").textContent?.replace(/\s+/g, " ").trim()).toBe(BEFORE_OBSERVE);
    });

    it("uses English fallback for legacy Spanish singular, plural, and zero counts", () => {
      renderCard(
        data({
          config: { ligado: true, modo: "observacao" },
          por_tarefa: [{ ...HUMAN, percebidos: { dias: 30, mensagens: 1, conversas: [conversation(1)] } }],
        }),
        { idioma: "es" },
      );
      expect(screen.getByTestId("jev-percebidos-humano")).toHaveTextContent(
        "In the last 30 days, Jev detected 1 message asking to talk to a person in which today's rule didn't recognize the request.",
      );
      expect(screen.getByTestId("jev-tarefa-humano")).toHaveTextContent("Detect requests to talk to a person");
      cleanup();
  // Translate the WHOLE message, including plural forms—no Portuguese fragments.
      renderCard(
        data({
          config: { ligado: true, modo: "observacao" },
          por_tarefa: [{ ...HUMAN, percebidos: { dias: 30, mensagens: 7, conversas: [conversation(1)] } }],
        }),
        { idioma: "es" },
      );
      expect(screen.getByTestId("jev-percebidos-humano")).toHaveTextContent(
        "In the last 30 days, Jev detected 7 messages asking to talk to a person in which today's rule didn't recognize the request.",
      );
  // Keep the number highlighted where the translated message places it.
      expect(within(screen.getByTestId("jev-percebidos-humano")).getByText("7")).toHaveClass("font-medium");
      cleanup();
  // Also translate the zero-state message in full.
      renderCard(
        data({
          config: { ligado: true, modo: "observacao" },
          por_tarefa: [{ ...HUMAN, percebidos: { dias: 30, mensagens: 0, conversas: [] } }],
        }),
        { idioma: "es" },
      );
      expect(screen.getByTestId("jev-percebidos-humano")).toHaveTextContent(
        "In the last 30 days, Jev hasn't yet detected any message asking to talk to a person in which today's rule didn't recognize the request.",
      );
    });
  });

  it("the router explains that agreement means routing to the same agent", () => {
    const ROUTER = { id: "roteador", ponto: "intent_router", rotulo: "Choose which agent handles it", oQueFaz: "Escolhe.", estado: "observando", novo: false } as const;
    renderCard(data({ config: { ligado: true, modo: "observacao" }, por_tarefa: [{ ...ROUTER, observacao: { dias: 30, comparadas: 4, concordaram: 3 } }] }));
    expect(screen.getByTestId("jev-concordancia-roteador")).toHaveTextContent(/would have taken the client to the same agent in 3 of 4/);
  });

  it("pauses only one task: the new task (started independently) and sentiment each pause by task — Jev stays enabled", async () => {
    renderCard(
      data({
        config: { ligado: true, modo: "observacao" },
        por_tarefa: [{ ...CLIMATE, estado: "observando" }, NEW_TASK],
      }),
    );
    const pause = within(screen.getByTestId("jev-tarefa-manipulacao")).getByRole("button", {
      name: "Pause this task",
    });
    fireEvent.click(pause);
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    fireEvent.click(
      within(screen.getByTestId("jev-tarefa-clima")).getByRole("button", { name: "Pause this task" }),
    );
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(2));
  // `modo` has no "disabled" state; climate also follows its task state.
    expect(apiCalls.map((c) => c.corpo)).toEqual([
      { tarefa: "manipulacao", estado: "desligada" },
      { tarefa: "clima", estado: "desligada" },
    ]);
  });

  it("deciding on one task and observing another: the card does not generalize, and each row explains its decisions", () => {
    renderCard(
      data({
        config: { ligado: true, modo: "observacao" },
        por_tarefa: [
          { ...CLIMATE, estado: "observando" },
          { ...NEW_TASK, estado: "decidindo", novo: false },
        ],
      }),
    );
    expect(card()).toHaveAttribute("data-estado", "decidindo");
    expect(screen.getByText("Decides partly")).toBeInTheDocument();
    expect(screen.queryByText("Deciding")).toBeNull();
    expect(card()).toHaveTextContent("Deciding in part — each task below says whether Jev decides or only observes in it.");
    expect(screen.queryByText(/Jev measures first/i)).toBeNull();
  // Avoid saying "your AI still decides" next to the "Decides" badge; both used the same verb.
    expect(screen.getByTestId("jev-decide-manipulacao")).toHaveTextContent(
      "Jev’s alert now counts alongside your usual AI’s: the stronger of the two counts, and Jev never clears its.",
    );
    expect(screen.queryByTestId("jev-decide-clima")).toBeNull();
  });

  it("both deciding: the full badge, with sentiment saying Jev measures first — only in its own row", () => {
    renderCard(
      data({
        config: { ligado: true, modo: "decide" },
        por_tarefa: [
          { ...CLIMATE, estado: "decidindo" },
          { ...NEW_TASK, estado: "decidindo", novo: false },
        ],
      }),
    );
    expect(screen.getByText("Deciding")).toBeInTheDocument();
    expect(screen.getByTestId("jev-decide-clima")).toHaveTextContent(
      "Jev measures first; your usual AI only steps in if it doesn’t respond.",
    );
    expect(screen.getByTestId("jev-decide-manipulacao")).not.toHaveTextContent(/Jev measures first/i);
  });

  it("a task stopped by its disabled layer says it cannot run, without comparison or 'Deixar decidir', and does not make the card observe", () => {
    renderCard(
      data({
        config: { ligado: true, modo: "decide" },
        por_tarefa: [
          { ...CLIMATE, estado: "decidindo" },
          { ...NEW_TASK, sem_camada: true, observacao: { dias: 30, comparadas: 0, concordaram: 0 } },
        ],
      }),
    );
    const newKey = screen.getByTestId("jev-tarefa-manipulacao");
    expect(newKey).toHaveTextContent("Doesn't run");
    expect(newKey).not.toHaveTextContent("Only observes");
  // Use the name shown on the agent screen ("Security" is only our shorthand), with a link.
    const layerDisabled = screen.getByTestId("jev-sem-camada-manipulacao");
    expect(layerDisabled).toHaveTextContent(/Doesn't run right now: the “Detect attempt to manipulate the assistant” check is off\. It applies to the whole company: turn it on by opening any agent, in the “Checks before sending” tab, under “Before the assistant reads\.” Jev only asks where your regular AI also asks\./);
    expect(layerDisabled).not.toHaveTextContent(/Security/);
    expect(within(layerDisabled).getByRole("link", { name: "Open the agents" })).toHaveAttribute("href", "/app/ai/agents");
    expect(screen.queryByTestId("jev-concordancia-manipulacao")).toBeNull();
    expect(within(newKey).queryByRole("button", { name: "Let Jev decide" })).toBeNull();
  // Keep the option to opt out.
    expect(within(newKey).getByRole("button", { name: "Pause this task" })).toBeInTheDocument();
  // Climate decides; a paused task should not change the badge to "Partly decides."
    expect(screen.getByText("Deciding")).toBeInTheDocument();
    expect(screen.queryByText("Decides partly")).toBeNull();
    expect(isJevReady(data({ config: { ligado: true }, por_tarefa: [{ ...NEW_TASK, sem_camada: true }] }), "jailbreak_detect")).toBeNull();
  });

  it("control: with the layer enabled, the same task only observes and offers to decide", () => {
    renderCard(data({ config: { ligado: true, modo: "observacao" }, por_tarefa: [{ ...NEW_TASK, sem_camada: false }] }));
    const newKey = screen.getByTestId("jev-tarefa-manipulacao");
    expect(newKey).toHaveTextContent("Only observes");
    expect(screen.queryByTestId("jev-sem-camada-manipulacao")).toBeNull();
    expect(within(newKey).getByRole("button", { name: "Let Jev decide" })).toBeInTheDocument();
  });

  it("a router task without an active router says it cannot run and points to activation, without comparison or 'Deixar decidir'", () => {
    const ROUTER = {
      id: "roteador",
      ponto: "intent_router",
      rotulo: "Choose which agent handles it",
      oQueFaz: "Escolhe o agente.",
      estado: "observando",
      novo: true,
    } as const;
    renderCard(
      data({
        config: { ligado: true, modo: "decide" },
        por_tarefa: [
          { ...CLIMATE, estado: "decidindo" },
          { ...ROUTER, sem_roteador: true, observacao: { dias: 30, comparadas: 0, concordaram: 0 } },
        ],
      }),
    );
    const router = screen.getByTestId("jev-tarefa-roteador");
    expect(router).toHaveTextContent("Doesn't run");
    const routerDisabled = screen.getByTestId("jev-sem-roteador-roteador");
    expect(routerDisabled).toHaveTextContent(/no active intent router has intents for Jev to choose from\./);
    expect(within(routerDisabled).getByRole("link", { name: "Open the routers" })).toHaveAttribute("href", "/app/ai/routers");
    expect(screen.queryByTestId("jev-concordancia-roteador")).toBeNull();
    expect(within(router).queryByRole("button", { name: "Let Jev decide" })).toBeNull();
    expect(screen.queryByText("Decides partly")).toBeNull();
    expect(isJevReady(data({ config: { ligado: true }, por_tarefa: [{ ...ROUTER, sem_roteador: true }] }), "intent_router")).toBeNull();

  // Control: with an active router, the same task observes and offers a decision.
    cleanup();
    renderCard(data({ config: { ligado: true, modo: "observacao" }, por_tarefa: [{ ...ROUTER, sem_roteador: false }] }));
    const active = screen.getByTestId("jev-tarefa-roteador");
    expect(active).toHaveTextContent("Only observes");
    expect(screen.queryByTestId("jev-sem-roteador-roteador")).toBeNull();
    expect(within(active).getByRole("button", { name: "Let Jev decide" })).toBeInTheDocument();
  });

  it("a new task without observations in the response does not invent agreement", () => {
    renderCard(data({ config: { ligado: true, modo: "observacao" }, por_tarefa: [NEW_TASK] }));
    expect(screen.queryByTestId("jev-concordancia-manipulacao")).toBeNull();
  });
});

describe("CartaoDoJev — without regular AI, tasks retain their own rows", () => {
  const CLIMATE = { id: "clima", ponto: "sentiment_classify", rotulo: "Measure the conversation's mood", oQueFaz: "Mede.", novo: false } as const;
  const NEW_TASK = { id: "manipulacao", ponto: "jailbreak_detect", rotulo: "Detect manipulation attempts", oQueFaz: "Percebe.", estado: "observando", novo: true } as const;

  it("deciding alone: sentiment reports independent decisions and only offers pause; the new task observes with its own buttons", () => {
    renderCard(data({ config: { ligado: true }, tem_ia_de_sempre: false, por_tarefa: [{ ...CLIMATE, estado: "observando" }, NEW_TASK] }));
    expect(card()).toHaveAttribute("data-estado", "sozinho");
    expect(card()).toHaveTextContent(/Deciding alone on mood — the company doesn’t yet have a main AI that measures mood, so Jev measures without a backup\./);
    const climateTask = screen.getByTestId("jev-tarefa-clima");
    expect(climateTask).toHaveTextContent("Decides on its own");
    expect(within(climateTask).getByRole("button", { name: "Pause this task" })).toBeInTheDocument();
    expect(within(climateTask).queryByRole("button", { name: "Let Jev decide" })).toBeNull();
    expect(screen.queryByTestId("jev-concordancia")).toBeNull();
    const newKey = screen.getByTestId("jev-tarefa-manipulacao");
    expect(newKey).toHaveTextContent("Only observes");
    expect(within(newKey).getByRole("button", { name: "Pause this task" })).toBeInTheDocument();
    expect(within(newKey).getByRole("button", { name: "Let Jev decide" })).toBeInTheDocument();
  });

  it("paused sentiment without regular AI warns BEFORE resuming that it will decide alone", () => {
    renderCard(data({ config: { ligado: true }, tem_ia_de_sempre: false, por_tarefa: [{ ...CLIMATE, estado: "desligada" }, NEW_TASK] }));
    expect(screen.getByTestId("jev-religar-clima-sozinho")).toHaveTextContent(/Without a main AI, the reactivated mood check goes back to deciding on its own:/);
    expect(screen.getByTestId("jev-tarefa-clima")).toHaveTextContent("Paused");
  });

  it("control: with regular AI, resuming sentiment does not show that warning", () => {
    renderCard(data({ config: { ligado: true }, por_tarefa: [{ ...CLIMATE, estado: "desligada" }, NEW_TASK] }));
    expect(screen.queryByTestId("jev-religar-clima-sozinho")).toBeNull();
  });

  it("paused with a task that only says 'Não roda': does not say all tasks are disabled", () => {
    renderCard(
      data({
        config: { ligado: true },
        por_tarefa: [
          { ...CLIMATE, estado: "desligada" },
          { id: "roteador", ponto: "intent_router", rotulo: "Choose which agent handles it", oQueFaz: "Escolhe.", estado: "observando", novo: false, sem_roteador: true },
        ],
      }),
    );
    expect(card()).toHaveAttribute("data-estado", "em_pausa");
    expect(card()).not.toHaveTextContent(/with all tasks paused/);
    expect(card()).toHaveTextContent(/On, but no task is running right now:/);
  });
});


describe("independent router mode", () => {
  const withRouter = (canEdit = true, hasAi = true) => data({
    config: { ligado: true, modo_roteador: "comparacao" }, pode_editar: canEdit, roteador_tem_ia_de_sempre: hasAi,
    por_tarefa: [{ id: "roteador", ponto: "intent_router", rotulo: "Choose which agent handles it",
      oQueFaz: "Escolhe.", estado: "decidindo", novo: false }],
  });

  it("explains independent mode in the card and model selector without claiming parallel billing", () => {
    const d = withRouter();
    d.config.modo_roteador = "sob_demanda";
    renderCard(d);
    expect(screen.getByTestId("jev-decide-roteador")).toHaveTextContent("The usual AI only steps in on failure, low confidence or an invalid intent.");
    expect(screen.getByTestId("jev-decide-roteador")).not.toHaveTextContent("never Jev alone");
    expect(isJevReady(d, "intent_router")).toEqual({ decide: "Jev chooses first. The usual AI only steps in on failure, low confidence or an invalid intent." });
  });

  it("offers comparison or on-demand fallback and saves the selection", async () => {
    renderCard(withRouter());
    const modo = screen.getByLabelText("How the router queries the AIs");
    expect(modo).toHaveValue("comparacao");
    fireEvent.change(modo, { target: { value: "sob_demanda" } });
    await waitFor(() => expect(apiCalls.some((c) => c.metodo === "PATCH")).toBe(true));
    expect(apiCalls.find((c) => c.metodo === "PATCH")?.corpo).toEqual({ modo_roteador: "sob_demanda" });
    expect(screen.getByRole("link", { name: "View routing results" })).toHaveAttribute("href", "/app/ai/runs?tab=roteamento");
  });

  it("without regular AI (decision B), on-demand mode cannot be enabled and the card explains why", () => {
    renderCard(withRouter(true, false));
    const modo = screen.getByLabelText("How the router queries the AIs");
    expect(within(modo).getByRole("option", { name: "Jev; usual AI only as fallback" })).toBeDisabled();
    expect(screen.getByTestId("jev-modo-roteador-sem-ia")).toHaveTextContent("Without your usual AI, Jev doesn't choose the agent on its own:");
  });

  it("without regular AI, a previously saved on-demand mode means comparison: the selector and card explain this", () => {
    const d = withRouter(true, false);
    d.config.modo_roteador = "sob_demanda";
    renderCard(d);
    expect(screen.getByLabelText("How the router queries the AIs")).toHaveValue("comparacao");
    expect(isJevReady(d, "intent_router")).not.toEqual({ decide: expect.stringContaining("Jev chooses first") });
  });

  it("read-only users see the mode but cannot change it", () => {
    renderCard(withRouter(false));
    expect(screen.getByLabelText("How the router queries the AIs")).toBeDisabled();
  });
});

describe("CartaoDoJev — the follow-up task, which only observes", () => {
  const CLIMATE = { id: "clima", ponto: "sentiment_classify", rotulo: "Measure the conversation's mood", oQueFaz: "Mede.", novo: false } as const;
  const FOLLOWUP = {
    id: "followup",
    ponto: "followup_classify",
    rotulo: FOLLOWUP_TASK.rotulo,
    oQueFaz: FOLLOWUP_TASK.oQueFaz,
    estado: "observando",
    novo: true,
    sem_fluxo: false,
    observacao: { dias: 30, comparadas: 4, concordaram: 3 },
  } as const;
  const HUMAN = {
    id: "humano",
    ponto: null,
    rotulo: HUMAN_REQUEST_TASK.rotulo,
    oQueFaz: HUMAN_REQUEST_TASK.oQueFaz,
    estado: "observando",
    novo: false,
    sem_atendente: null,
    percebidos: { dias: 30, mensagens: 0, conversas: [] as Array<{ href: string; em: string }> },
  } as const;

  it("observing: agreement is the same outcome, explains the missing button, and offers only ways to opt out", () => {
    renderCard(data({ config: { ligado: true, modo: "observacao" }, por_tarefa: [{ ...CLIMATE, estado: "observando" }, FOLLOWUP] }));
    const row = screen.getByTestId("jev-tarefa-followup");
    expect(row).toHaveTextContent("Only observes");
    expect(screen.getByTestId("jev-concordancia-followup")).toHaveTextContent(
      "In the last 30 days, Jev and your usual AI put the client's reply in the same flow output in 3 of 4 messages.",
    );
    expect(screen.getByTestId("jev-concordancia-numeros-followup")).toHaveTextContent("3 of 4");
    expect(screen.getByTestId("jev-so-observa-followup")).toHaveTextContent(FOLLOWUP_TASK.soObserva);
  // "New" without promising a button it does not have.
    expect(screen.getByTestId("jev-nova-followup")).toHaveTextContent("Started on its own, only observing: nothing changes for the client.");
    expect(screen.getByTestId("jev-nova-followup")).not.toHaveTextContent(/\bdecide\b/i);
    expect(within(row).queryByRole("button", { name: "Let Jev decide" })).toBeNull();
    expect(within(row).getByRole("button", { name: "Keep only observing" })).toBeInTheDocument();
    expect(within(row).getByRole("button", { name: "Pause this task" })).toBeInTheDocument();
  // Climate still offers decide mode; the card message describes it (control).
    expect(within(screen.getByTestId("jev-tarefa-clima")).getByRole("button", { name: "Let Jev decide" })).toBeInTheDocument();
    expect(screen.getByTestId("jev-tarefas").previousElementSibling).toHaveTextContent(
      "Observing — your usual AI still decides. Compare the two before letting Jev decide.",
    );
  // On the point card, Jev observes while the model decides.
    expect(isJevReady(data({ config: { ligado: true }, por_tarefa: [FOLLOWUP] }), "followup_classify")).toBe("observacao");
  });

  it("only this task compares: the card does not promise to let Jev decide", () => {
    renderCard(data({ config: { ligado: true, modo: "observacao" }, por_tarefa: [{ ...CLIMATE, estado: "desligada" }, FOLLOWUP] }));
    const frase = screen.getByTestId("jev-tarefas").previousElementSibling;
    expect(frase).toHaveTextContent("Observing — your usual AI decides, and Jev is only compared with it.");
    expect(frase).not.toHaveTextContent(/let Jev decide/);
  });

  it.each([
    [
      "observando",
      "Observing — where Jev compares, your usual AI decides, and Jev is only compared with it. For client requests, it only counts the messages in which today's rule didn't recognize the request.",
    ],
    [
      "decidindo",
      "Observing — where Jev compares, your usual AI decides, and Jev is only compared with it. For client requests, it counts the messages in which today's rule didn't recognize the request, and notifies the team.",
    ],
  ] as const)("this task and a request task in %s: the sentence explains each role without an unavailable button", (requestState, expected) => {
    renderCard(
      data({
        config: { ligado: true, modo: "observacao" },
        por_tarefa: [{ ...CLIMATE, estado: "desligada" }, FOLLOWUP, { ...HUMAN, estado: requestState }],
      }),
    );
    expect(screen.getByTestId("jev-tarefas").previousElementSibling).toHaveTextContent(expected);
  });

  it("without a published follow-up containing the step, says it cannot run and points to publishing, without comparison or an observing explanation", () => {
    renderCard(
      data({
        config: { ligado: true, modo: "observacao" },
        por_tarefa: [{ ...CLIMATE, estado: "observando" }, { ...FOLLOWUP, sem_fluxo: true, observacao: { dias: 30, comparadas: 0, concordaram: 0 } }],
      }),
    );
    const row = screen.getByTestId("jev-tarefa-followup");
    expect(row).toHaveTextContent("Doesn't run");
    expect(row).not.toHaveTextContent("Only observes");
    const noFlow = screen.getByTestId("jev-sem-fluxo-followup");
    expect(noFlow).toHaveTextContent("no published follow-up has the “Classify (AI)” step with two or more outputs.");
    expect(within(noFlow).getByRole("link", { name: "Open follow-ups" })).toHaveAttribute("href", "/app/ai/followups");
    expect(screen.queryByTestId("jev-concordancia-followup")).toBeNull();
    expect(screen.queryByTestId("jev-so-observa-followup")).toBeNull();
    expect(screen.queryByTestId("jev-nova-followup")).toBeNull();
    expect(within(row).getByRole("button", { name: "Pause this task" })).toBeInTheDocument();
    expect(isJevReady(data({ config: { ligado: true }, por_tarefa: [{ ...FOLLOWUP, sem_fluxo: true }] }), "followup_classify")).toBeNull();
  });

  it("before enabling: without a classifying follow-up, explains why it cannot run and does not promise decisions", () => {
    renderCard(
      data({
        por_tarefa: [
          { ...CLIMATE, estado: "desligada", ao_ligar: "desligada" },
          { ...FOLLOWUP, estado: "desligada", ao_ligar: "observando", novo: false },
        ],
      }),
    );
    expect(screen.getByTestId("jev-ao-ligar-followup")).toHaveTextContent("(Only observes)");
    expect(screen.queryByTestId("jev-ao-ligar-sem-fluxo-followup")).toBeNull();
    expect(screen.getByTestId("jev-ao-ligar").textContent?.replace(/\s+/g, " ").trim()).toBe(
      "Where it only observes, your usual AI keeps deciding. Paused tasks stay that way: after turning on Jev, turn them back on in the list that appears here.",
    );

    cleanup();
    renderCard(
      data({
        por_tarefa: [
          { ...CLIMATE, estado: "desligada", ao_ligar: "observando" },
          { ...FOLLOWUP, estado: "desligada", ao_ligar: "observando", novo: false, sem_fluxo: true },
        ],
      }),
    );
    expect(screen.getByTestId("jev-ao-ligar-followup")).toHaveTextContent("(Doesn't run)");
    const noFlowWhenEnabled = screen.getByTestId("jev-ao-ligar-sem-fluxo-followup");
    expect(noFlowWhenEnabled).toHaveTextContent(/no published follow-up has the “Classify \(AI\)” step with two or more outputs/);
  // Show where to resolve this before enabling; this is the first view for someone who has not published.
    expect(within(noFlowWhenEnabled).getByRole("link", { name: "Open follow-ups" })).toHaveAttribute(
      "href",
      "/app/ai/followups",
    );
  // Climate observes and can decide: use the usual message (control).
    expect(screen.getByTestId("jev-ao-ligar")).toHaveTextContent(
      "Where it only observes, your usual AI keeps deciding, and you compare the two before letting Jev decide.",
    );
  });

  it("shows the English fallback for both follow-up explanations with a legacy Spanish locale", () => {
    renderCard(
      data({
        config: { ligado: true, modo: "observacao" },
        por_tarefa: [{ ...CLIMATE, estado: "observando" }, FOLLOWUP, { ...FOLLOWUP, id: "followup_2", ponto: null, sem_fluxo: true }],
      }),
      { idioma: "es" },
    );
    expect(screen.getByTestId("jev-so-observa-followup")).toHaveTextContent(/^In this version, Jev only observes this task/);
    expect(screen.getByTestId("jev-sem-fluxo-followup_2")).toHaveTextContent(/^Doesn't run right now: no published follow-up/);
    expect(screen.getByTestId("jev-concordancia-followup")).toHaveTextContent(/put the client's reply in the same flow output in 3 of 4 messages\./);
  });
});

describe("CartaoDoJev — the healthcare warning (DEC-012 #2)", () => {
  it("warns healthcare users that the data is sensitive and the TypeSafe contract must cover it", () => {
    renderCard(data());
    const notice = screen.getByTestId("jev-aviso-area-saude");
    expect(notice).toHaveTextContent(/If your company is in healthcare:/);
    expect(notice).toHaveTextContent(/the messages Jev reads may contain health data, which the LGPD treats as sensitive\./);
    expect(notice).toHaveTextContent(/whether the TypeSafe contract covers that kind of data\./);
  });
});
