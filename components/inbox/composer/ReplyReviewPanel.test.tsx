import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const deps = vi.hoisted(() => ({ get: vi.fn() }));

vi.mock("@/lib/api/client", () => ({ apiClient: { get: deps.get, post: vi.fn() } }));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (texto: string) => texto }));

import { motivoDoVeto } from "@/lib/agent-engine/agent/sugestao-de-resposta";
import { ReplyReviewPanel } from "./ReplyReviewPanel";

const GENERICA = "Check the agent's settings and try generating again.";
const REESCRITA = /Uma versão anterior desta sugestão foi barrada/;

const draft = (extra: Record<string, unknown> = {}) => ({
  id: "d1",
  revision: "1",
  status: "failed",
  original_body: null,
  edited_body: null,
  error_code: null,
  proposals: [],
  ...extra,
});

function montar(drafts: unknown[]) {
  deps.get.mockResolvedValue({ data: { drafts } });
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <ReplyReviewPanel conversationId="c1" />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("o painel diz QUAL veto barrou a sugestão (issue #2975)", () => {
  it("⭐ failed com código conhecido mostra a causa, não a frase genérica", async () => {
    montar([draft({ error_code: "messaging_window_closed" })]);

    expect(await screen.findByText(/The 24-hour window with this contact has closed:/)).toBeTruthy();
    expect(screen.queryByText(GENERICA)).toBeNull();
  });

  it("failed SEM código mantém o texto de sempre", async () => {
    montar([draft({ error_code: null })]);

    expect(await screen.findByText(GENERICA)).toBeTruthy();
  });

  it("failed com código DESCONHECIDO também cai no texto de sempre", async () => {
    montar([draft({ error_code: "veto_novo_sem_par" })]);

    expect(await screen.findByText(GENERICA)).toBeTruthy();
  });

  const FAMILIAS: Array<[string, string, RegExp, RegExp]> = [
    [
      "contato bloqueado (opt-out)",
      "contato_bloqueado",
      /não receber mensagens/,
      /CONTRADIZ|sem apoio/,
    ],
    ["LGPD anonimizado", "lgpd_anonymized", /anonymized/, /CONTRADIZ|sem apoio/],
    ["janela de 24h fechada", "messaging_window_closed", /janela de 24 horas/, /CONTRADIZ/],
    ["promessa fora da tabela", "promise_out_of_table", /fora da tabela aprovada/, /CONTRADIZ/],
    [
      "#2231 afirmação CONTRADITA",
      "factual_claim_contradicted",
      /CONTRADIZ/,
      /sem apoio no material de referência/,
    ],
    [
      "#2231 afirmação SEM APOIO",
      "factual_claim_unsupported",
      /sem apoio no material de referência/,
      /CONTRADIZ/,
    ],
    ["falha de geração", "generation_failed", /A geração da sugestão falhou/, /CONTRADIZ/],
  ];

  it.each(FAMILIAS)(
    "família %s: o painel mostra a frase dela, e não a da vizinha",
    async (_familia, codigo, contem, naoContem) => {
      montar([draft({ error_code: codigo })]);

      const causa = await screen.findByText(contem);
      expect(causa.textContent).not.toMatch(naoContem);
      expect(screen.queryByText(GENERICA)).toBeNull();
    },
  );

  it("pendente com texto e código conta que uma versão anterior foi barrada, e por quê", async () => {
    montar([draft({ status: "pending", original_body: "Oi", error_code: "messaging_window_closed" })]);

    expect(await screen.findByText("Suggestion to review")).toBeTruthy();
    const aviso = screen.getByText(REESCRITA);
    expect(aviso.textContent).toMatch(/janela de 24 horas/);
    expect(screen.queryByText(GENERICA)).toBeNull();
  });
});

describe("a sugestão que veio depois de uma versão barrada avisa no painel (doc 234, issue #2975)", () => {
  it("⭐ afirmação sem apoio barrada e reescrita: o aviso traz o motivo da família certa", async () => {
    montar([
      draft({
        status: "pending",
        original_body: "Temos o plano anual com desconto.",
        error_code: "factual_claim_unsupported",
      }),
    ]);

    const aviso = await screen.findByText(REESCRITA);
    expect(aviso.textContent).toMatch(/sem apoio no material de referência/);
    expect(aviso.textContent).not.toMatch(/CONTRADIZ/);
    // A sugestão continua oferecida: o aviso informa, não tira o botão.
    expect(screen.getByRole("button", { name: "Approve and send" })).toBeTruthy();
  });

  it("CONTROLE: pendente sem código não mostra aviso nenhum", async () => {
    montar([draft({ status: "pending", original_body: "Oi", error_code: null })]);

    expect(await screen.findByText("Suggestion to review")).toBeTruthy();
    expect(screen.queryByText(REESCRITA)).toBeNull();
  });

  it("CONTROLE: pendente só com proposta (decidiu não responder) não fala em reescrita", async () => {
    montar([
      draft({
        status: "pending",
        original_body: "",
        error_code: "no_candidate",
        proposals: [{ tool: "crm_request_human_handoff", arguments: {} }],
      }),
    ]);

    expect(await screen.findByText("Suggestion to review")).toBeTruthy();
    expect(screen.queryByText(REESCRITA)).toBeNull();
  });

  it("CONTROLE: ferramenta desconhecida na prévia não é versão barrada", async () => {
    montar([draft({ status: "pending", original_body: "Oi, tudo bem?", error_code: "unknown_preview_tool" })]);

    expect(await screen.findByText("Suggestion to review")).toBeTruthy();
    expect(screen.queryByText(REESCRITA)).toBeNull();
    expect(screen.queryByText(/ação que a prévia não reconhece/)).toBeNull();
  });

  it("CONTROLE: código desconhecido em pendente não inventa motivo", async () => {
    montar([draft({ status: "pending", original_body: "Oi", error_code: "veto_novo_sem_par" })]);

    expect(await screen.findByText("Suggestion to review")).toBeTruthy();
    expect(screen.queryByText(REESCRITA)).toBeNull();
  });
});

describe("o aviso da versão barrada não manda agir nem afirma o que não sabe (doc 234)", () => {
  it.each(["factual_claim_unsupported", "factual_claim_contradicted", "messaging_window_closed"])(
    "%s: o aviso traz a causa curta e nenhuma instrução",
    async (codigo) => {
      montar([draft({ status: "pending", original_body: "Oi, tudo bem?", error_code: codigo })]);

      const aviso = await screen.findByText(REESCRITA);
      const causa = motivoDoVeto(codigo)!.causa!;
      expect(aviso.textContent).toBe(
        `An earlier version of this suggestion was blocked: ${causa}. Check it before sending.`,
      );
      expect(aviso.textContent).not.toMatch(/gere de novo/i);
      expect(aviso.textContent).not.toMatch(/nada foi enviado/i);
      expect(aviso.textContent).not.toMatch(/é a reescrita/);
    },
  );

  it.each(["approved", "failed"])(
    "CONTROLE: %s com texto e código de veto não mostra o aviso",
    async (status) => {
      montar([
        draft({ status, original_body: "Temos o plano anual.", error_code: "factual_claim_unsupported" }),
      ]);

      expect(await screen.findByText(/Reply approved: waiting to send/)).toBeTruthy();
      expect(screen.queryByText(REESCRITA)).toBeNull();
    },
  );
});
