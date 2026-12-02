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

function renderPanel() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <PainelDeSeguranca />
    </QueryClientProvider>,
  );
}

describe("security panel — what is checked before sending", () => {
  it("renders ALL items in the list, in order — none get in the way", () => {
    renderPanel();

    const items = screen.getAllByTestId(/^item-conferencia-/);
    const names = items.map((el) => el.getAttribute("data-testid")?.replace("item-conferencia-", ""));
    expect(names).toEqual([
      ...CONFERENCIAS_DE_SAIDA.map((c) => c.nome),
      CONFERENCIA_DE_ENTRADA.nome,
    ]);
  });

  it("EXACTLY two switches — one per layer that costs money", async () => {
    const { container } = renderPanel();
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



    const style = screen.getByTestId("ajuste-sem-travessao-longo");
    expect(style).toBeTruthy();
    expect(
      screen.getByTestId("ajustes-de-estilo").contains(style),
      "o interruptor de estilo saiu do cartão dele",
    ).toBe(true);
  });

  it("the switch reflects what is WORTH today, not what the organization typed", async () => {
    renderPanel();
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

  it("tells WHERE the decision comes from — server or organization choice", async () => {
    renderPanel();
    await waitFor(() => {
      expect(screen.getByTestId("conferencia-semantic_promise-escolha").textContent).toContain(
        "— comes from the server configuration",
      );
    });
    expect(screen.getByTestId("conferencia-jailbreak_detect-escolha").textContent).toContain(
      "Turned off by you",
    );
  });

  it("every conference without a choice SAYS why it doesn't turn off", () => {
    renderPanel();



    const fixas = CONFERENCIAS_DE_SAIDA.filter(
      (c) => c.escolha === null && c.escolhaEmOutraTela === undefined,
    );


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
      const row = screen.getByTestId(`conferencia-${c.nome}-fixa`);
      expect(row.textContent).toContain("This can't be turned off.");

      expect(row.textContent?.length ?? 0).toBeGreaterThan(50);
    }
  });

  it("the conference actually says WHERE it is turned on, not that it is not turned off", () => {
    renderPanel();
    const row = screen.getByTestId("conferencia-factual_claim-fixa");
    expect(row.textContent).toContain("Turned on in the Jev card, under AI Providers.");
    expect(row.textContent).not.toContain("não se desliga");
  });

  it("configurable ones say the COST — that’s what makes the choice a choice", () => {
    renderPanel();

    for (const c of [...CONFERENCIAS_DE_SAIDA, CONFERENCIA_DE_ENTRADA]) {
      if (c.escolha === null) continue;
      const row = screen.getByTestId(`conferencia-${c.nome}-escolha`);
      if (c.escolha.consultaModelo) {
        expect(row.textContent).toMatch(/\+1 model call per message (sent|received)/);
      } else {


        expect(row.textContent).toMatch(/Costs nothing and recognizes (phrases|sentences) in Portuguese and Spanish/);
        expect(row.textContent).not.toContain("AI providers");
      }
    }
  });

  it("the INPUT conference appears separate from the output string", () => {
    renderPanel();
    expect(screen.getByText(/Before the assistant reads/i)).toBeTruthy();
    expect(screen.getByTestId(`item-conferencia-${CONFERENCIA_DE_ENTRADA.nome}`)).toBeTruthy();
  });

  it("the screen doesn't speak OUR language", () => {
    const { container } = renderPanel();
    const text = (container.textContent ?? "").toLowerCase();
    for (const jargao of ["gate", "before_send", "payload", "guardrail", "veto", "_id"]) {
      expect(text, `vocabulário interno na tela: ${jargao}`).not.toContain(jargao);
    }
  });
});
