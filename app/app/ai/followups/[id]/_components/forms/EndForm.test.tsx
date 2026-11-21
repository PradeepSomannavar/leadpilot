import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, describe, expect, it, vi } from "vitest";


import { ACOES_AO_FINALIZAR, EndForm } from "./EndForm";

// A lista de fluxos para encadear vem de um hook de rede; o teste isola o
// formulário e fixa a lista (um ativo, um rascunho — só o ativo é oferecido).
vi.mock("@/hooks/followup/useFollowupFlows", () => ({
  useFollowupFlows: () => ({
    data: [
      {
        id: "flow-b",
        name: "Financiamento",
        status: "active",
        active_version_id: "ver-b",
        handoff_policy: "none",
        updated_at: "2026-09-17T00:00:00Z",
      },
      {
        id: "flow-draft",
        name: "Draft",
        status: "draft",
        active_version_id: null,
        handoff_policy: "none",
        updated_at: "2026-09-17T00:00:00Z",
      },
    ],
  }),
}));

beforeAll(() => {
  // Radix Select usa pointer capture e scrollIntoView; o jsdom não implementa
  // nenhum dos dois e o clique no gatilho morre antes de abrir a lista.
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.setPointerCapture ??= () => {};
  Element.prototype.releasePointerCapture ??= () => {};
  Element.prototype.scrollIntoView ??= () => {};
});

const usuario = () => userEvent.setup({ delay: null });

const TETO_MS = 30_000;

describe("EndForm — seletor de resultado", () => {
  it("oferece Convertido/Esgotado/Personalizado e grava o wire da escolha", { timeout: TETO_MS }, async () => {
    const gravados: Array<{ outcome: string }> = [];
    const user = usuario();
    render(
      <EndForm
        config={{ outcome: "exhausted" }}
        onChange={(c) => gravados.push(c as { outcome: string })}
      />,
    );

    await user.click(screen.getByRole("combobox", { name: "Result" }));

    const itens = await screen.findAllByRole("option");
    expect(itens.map((i) => i.textContent)).toEqual(["Converted", "Exhausted", "Custom"]);

    await user.click(screen.getByRole("option", { name: "Converted" }));

    // O rótulo é português; o que desce para o grafo continua sendo o wire.
    expect(gravados).toEqual([{ outcome: "converted" }]);
  });
});

describe("EndForm — encadear o próximo fluxo de atendimento", () => {
  it("oferece a ação, lista os fluxos ATIVOS e grava o id escolhido", { timeout: TETO_MS }, async () => {
    const gravados: Array<Record<string, unknown>> = [];
    const user = usuario();
    render(
      <EndForm
        config={{ outcome: "converted" }}
        onChange={(c) => gravados.push(c as Record<string, unknown>)}
        surface="atendimento"
        flowId="flow-a"
      />,
    );

    await user.click(screen.getByRole("combobox", { name: "When it finishes, what to do" }));
    await user.click(
      await screen.findByRole("option", { name: "Start another support flow" }),
    );

    await user.click(screen.getByRole("combobox", { name: "Next flow" }));
    const fluxos = await screen.findAllByRole("option");
    // O rascunho não aparece (só fluxo ativo encadeia), nem o próprio roteiro
    // (o motor ignoraria calado — prova prática do #1130, J5).
    expect(fluxos.map((f) => f.textContent)).toEqual(["Choose a flow", "Financiamento"]);

    await user.click(screen.getByRole("option", { name: "Financiamento" }));
    expect(gravados.at(-1)).toEqual({
      outcome: "converted",
      ao_finalizar: { tipo: "proximo_fluxo", fluxo: "flow-b" },
    });
  });
});

describe("EndForm por superfície (PR 3 do port do #1130)", () => {
  it("no FOLLOW-UP não há 'Ao concluir' (não existe para o relógio)", () => {
    render(<EndForm config={{ outcome: "converted" }} onChange={() => {}} />);
    expect(screen.getByRole("combobox", { name: "Result" })).toBeTruthy();
    expect(screen.queryByRole("combobox", { name: "When it finishes, what to do" })).toBeNull();
  });

  it("no ROTEIRO não há 'Resultado' — o desfecho é do motor", () => {
    render(<EndForm config={{ outcome: "converted" }} onChange={() => {}} surface="atendimento" />);
    expect(screen.queryByRole("combobox", { name: "Result" })).toBeNull();
    expect(screen.getByRole("combobox", { name: "When it finishes, what to do" })).toBeTruthy();
  });

  it("não oferece encadear no próprio roteiro", { timeout: TETO_MS }, async () => {
    const user = usuario();
    render(
      <EndForm
        config={{ outcome: "converted", ao_finalizar: { tipo: "proximo_fluxo", fluxo: "" } }}
        onChange={() => {}}
        surface="atendimento"
        flowId="flow-b"
      />,
    );
    await user.click(screen.getByRole("combobox", { name: "Next flow" }));
    const fluxos = await screen.findAllByRole("option");
    expect(fluxos.map((f) => f.textContent)).toEqual(["Choose a flow"]);
  });
});

describe("tradução das ações ao concluir", () => {
  // Saem de um `.map()` — a varredura de texto do i18n não as vê.
  it("toda ação tem rótulo em inglês sem mudar o valor persistido", () => {
    expect(ACOES_AO_FINALIZAR).toEqual([
      { valor: "nada", rotulo: "Nothing (just ends)" },
      { valor: "ia", rotulo: "Return to AI" },
      { valor: "skill", rotulo: "Call a skill" },
      { valor: "proximo_fluxo", rotulo: "Start another support flow" },
    ]);
  });
});
