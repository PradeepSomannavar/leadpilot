import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { PainelDeSeguranca } from "@/app/app/ai/agents/[id]/_components/PainelDeSeguranca";
import {
  CONFERENCIAS_DE_SAIDA,
  CONFERENCIA_DE_ENTRADA,
} from "@/lib/ai/guardrails/lista-de-conferencia";

vi.mock("@/lib/api/client", () => ({
  apiClient: {
    get: vi.fn(async () => ({
      data: {
        camadas: [
          { layer: "promessa_semantica", escolha: null, padraoDoAmbiente: true, efetivo: true },
          { layer: "jailbreak", escolha: false, padraoDoAmbiente: true, efetivo: false },
        ],
        podeEditar: true,
      },
    })),
    put: vi.fn(async () => ({ data: {} })),
  },
}));

function renderPainel() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <PainelDeSeguranca />
    </QueryClientProvider>,
  );
}

describe("painel de segurança — o que se confere antes de enviar", () => {
  it("renderiza TODOS os itens da lista, na ordem — nenhum fica pelo caminho", () => {
    renderPainel();

    const itens = screen.getAllByTestId(/^item-conferencia-/);
    const nomes = itens.map((el) => el.getAttribute("data-testid")?.replace("item-conferencia-", ""));
    expect(nomes).toEqual([
      ...CONFERENCIAS_DE_SAIDA.map((c) => c.nome),
      CONFERENCIA_DE_ENTRADA.nome,
    ]);
  });

  it("EXATAMENTE dois interruptores — um por camada que custa dinheiro", async () => {
    const { container } = renderPainel();
    await waitFor(() =>
      expect(
        container.querySelectorAll('[data-testid^="conferencia-"][role="switch"]'),
      ).toHaveLength(4),
    );
    const pagas = [...CONFERENCIAS_DE_SAIDA, CONFERENCIA_DE_ENTRADA].filter(
      (c) => c.escolha?.consultaModelo === true,
    );
    expect(pagas.map((c) => c.nome).sort()).toEqual(["jailbreak_detect", "semantic_promise"]);
    expect(screen.getByTestId("conferencia-semantic_promise-liga")).toBeTruthy();
    expect(screen.getByTestId("conferencia-jailbreak_detect-liga")).toBeTruthy();
    expect(screen.getByTestId("conferencia-clinical_claim-liga")).toBeTruthy();
    expect(screen.getByTestId("conferencia-commercial_restriction-liga")).toBeTruthy();

    // E o interruptor do estilo existe, FORA do cartão das conferências: se ele
    // migrar para dentro da lista, a contagem acima sobe um e reprova.
    const estilo = screen.getByTestId("ajuste-sem-travessao-longo");
    expect(estilo).toBeTruthy();
    expect(
      screen.getByTestId("ajustes-de-estilo").contains(estilo),
      "o interruptor de estilo saiu do cartão dele",
    ).toBe(true);
  });

  it("o interruptor reflete o que VALE hoje, não o que a organização digitou", async () => {
    renderPainel();
    await waitFor(() => {
      expect(screen.getByTestId("conferencia-semantic_promise-liga")).toHaveAttribute(
        "data-state",
        "checked",
      );
    });
    expect(screen.getByTestId("conferencia-jailbreak_detect-liga")).toHaveAttribute(
      "data-state",
      "unchecked",
    );
  });

  it("diz de ONDE vem a decisão — servidor ou escolha da organização", async () => {
    renderPainel();
    await waitFor(() => {
      expect(screen.getByTestId("conferencia-semantic_promise-escolha").textContent).toContain(
        "— comes from the server configuration",
      );
    });
    expect(screen.getByTestId("conferencia-jailbreak_detect-escolha").textContent).toContain(
      "Turned off by you",
    );
  });

  it("cada conferência sem escolha DIZ por que não se desliga", () => {
    renderPainel();

    // A conferência de fato (#2231) não tem interruptor AQUI, mas se liga no
    // cartão do Jev: dizer "não se desliga" sobre ela seria mentira.
    const fixas = CONFERENCIAS_DE_SAIDA.filter(
      (c) => c.escolha === null && c.escolhaEmOutraTela === undefined,
    );
    // O contrato é nominal: retirar uma conferência ou torná-la configurável
    // precisa reprovar mesmo que outra seja acrescentada e a contagem não mude.
    expect(fixas.map((c) => c.nome)).toEqual([
      "stop",
      "lgpd",
      "pacing",
      "messaging_window",
      "teto_de_respostas",
      "spinning",
      "promise",
      "concessao_sem_lastro",
      "case_promise",
      "internal_vocabulary",
      "agenda_stall",
      "horario_da_agenda",
      "registro_sem_efeito",
      "disclosure",
    ]);
    for (const c of fixas) {
      const linha = screen.getByTestId(`conferencia-${c.nome}-fixa`);
      expect(linha.textContent).toContain("This can't be turned off.");
      // Proibição sem razão é o que faz alguém procurar como contornar.
      expect(linha.textContent?.length ?? 0).toBeGreaterThan(50);
    }
  });

  it("a conferência de fato diz ONDE se liga, e não que não se desliga", () => {
    renderPainel();
    const linha = screen.getByTestId("conferencia-factual_claim-fixa");
    expect(linha.textContent).toContain("Turned on in the Jev card, under AI Providers.");
    expect(linha.textContent).not.toContain("não se desliga");
  });

  it("as configuráveis dizem o CUSTO — é o que torna a escolha uma escolha", () => {
    renderPainel();

    for (const c of [...CONFERENCIAS_DE_SAIDA, CONFERENCIA_DE_ENTRADA]) {
      if (c.escolha === null) continue;
      const linha = screen.getByTestId(`conferencia-${c.nome}-escolha`);
      if (c.escolha.consultaModelo) {
        expect(linha.textContent).toMatch(/\+1 model call per message (sent|received)/);
      } else {
        // A que não consulta modelo diz que não custa — e NÃO manda a pessoa a
        // Provedores escolher um modelo que ela não usa.
        expect(linha.textContent).toMatch(/Costs nothing and recognizes (phrases|sentences) in Portuguese and Spanish/);
        expect(linha.textContent).not.toContain("AI providers");
      }
    }
  });

  it("a conferência de ENTRADA aparece separada da cadeia de saída", () => {
    renderPainel();
    expect(screen.getByText(/Before the assistant reads/i)).toBeTruthy();
    expect(screen.getByTestId(`item-conferencia-${CONFERENCIA_DE_ENTRADA.nome}`)).toBeTruthy();
  });

  it("a tela não fala a NOSSA língua", () => {
    const { container } = renderPainel();
    const texto = (container.textContent ?? "").toLowerCase();
    for (const jargao of ["gate", "before_send", "payload", "guardrail", "veto", "_id"]) {
      expect(texto, `vocabulário interno na tela: ${jargao}`).not.toContain(jargao);
    }
  });
});
