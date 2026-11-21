import { render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { ActivityTab } from "@/app/app/webhooks/_components/ActivityTab";
import type { AutomationRuleRunRow } from "@/hooks/webhooks/useAutomationRules";

const estado = vi.hoisted(() => ({ runs: [] as unknown[] }));

vi.mock("@/hooks/webhooks/useAutomationRules", () => ({
  useAutomationRuns: () => ({
    data: { data: estado.runs },
    isLoading: false,
    refetch: vi.fn(),
    isRefetching: false,
  }),
  useResendAutomationRun: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (texto: string) => texto }));
vi.mock("@/hooks/i18n/useLocaleDeData", () => ({
  useLocaleDeData: () => undefined,
  useTagDeIdioma: () => "pt-BR",
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));

function corrida(
  actions: AutomationRuleRunRow["actions_result"],
  status: AutomationRuleRunRow["status"] = "failed",
): AutomationRuleRunRow {
  return {
    id: "run-1",
    organization_id: "org-1",
    rule_id: "rule-1",
    event_id: null,
    status,
    actions_result: actions,
    error: null,
    created_at: new Date().toISOString(),
    automation_rules: { name: "Regra da prova de tela" },
  };
}

function telaDaAba(run: AutomationRuleRunRow): string {
  estado.runs = [run];
  render(<ActivityTab />);
  return document.body.textContent ?? "";
}

/** Qualquer motivo em formato de código. Nenhum deles pode aparecer na tela. */
const CODIGO_CRU = /(membro_indeterminado|user_not_in_org|invalid_owner|missing_config|missing_input)/;

describe("aba Atividade: o motivo de parada chega em português, com o detalhe técnico", () => {
  it("a falha da consulta de membro diz o motivo, e não o código cru", () => {
    const tela = telaDaAba(
      corrida([
        {
          type: "assign_owner",
          status: "failed",
          error: "membro_indeterminado",
          detail: { reason: "membro_indeterminado", erro: "TypeError: fetch failed" },
        },
      ]),
    );

    // A frase: é ela que responde "por que a ação não aconteceu".
    expect(tela).toContain("We couldn't tell who handles this contact:");
    // E o identificador de máquina saiu da tela de quem atende.
    expect(tela).not.toMatch(CODIGO_CRU);
  });

  it("o detalhe do erro aparece ROTULADO e DEPOIS da frase", () => {
    const tela = telaDaAba(
      corrida([
        {
          type: "assign_owner",
          status: "failed",
          error: "membro_indeterminado",
          detail: { reason: "membro_indeterminado", erro: "TypeError: fetch failed" },
        },
      ]),
    );

    expect(tela).toContain("Technical detail:");
    expect(tela).toContain("TypeError: fetch failed");
    // Ordem: quem lê recebe primeiro a frase, depois o texto técnico.
    expect(tela.indexOf("Não deu para saber quem atende")).toBeLessThan(
      tela.indexOf("Technical detail:"),
    );
  });

  it("a falha que só traz `error` (sem detalhe nenhum) também ganha frase", () => {
    // `user_not_in_org` e `invalid_owner` são devolvidos SÓ em `error`: era o
    // segundo furo da issue, que o mapa não alcançava.
    const tela = telaDaAba(
      corrida([{ type: "assign_owner", status: "failed", error: "user_not_in_org" }]),
    );

    expect(tela).toContain("The person chosen as the owner isn't an agent on this team.");
    expect(tela).not.toMatch(CODIGO_CRU);
  });

  it("o motivo que pulou a ação também sai em português", () => {
    const tela = telaDaAba(
      corrida([{ type: "add_tag", status: "skipped", detail: { reason: "no_tags" } }], "partial"),
    );

    expect(tela).toContain("This action has no tag selected.");
    expect(tela).not.toMatch(CODIGO_CRU);
  });

  it("a ação que deu certo não ganha linha técnica", () => {
    const tela = telaDaAba(
      corrida([{ type: "add_tag", status: "success", detail: { added: [] } }], "success"),
    );

    expect(tela).not.toContain("Technical detail:");
  });

  it("motivo que a guarda não conhece ainda aparece (código é melhor que silêncio)", () => {
    const tela = telaDaAba(
      corrida([{ type: "add_tag", status: "skipped", detail: { reason: "motivo_ainda_sem_frase" } }], "partial"),
    );

    expect(tela).toContain("motivo_ainda_sem_frase");
  });

  it("a vez do rodízio sai do molde traduzível, com nome e posição colados depois (#2041)", () => {
    const tela = telaDaAba(
      corrida([{ type: "assign_owner", status: "success", detail: { user_id: "u-1", posicao: 2, nome: "Ana" } }], "success"),
    );

    expect(tela).toContain("Ana's turn, position 2 in the rotation queue.");
  });

  it("a automação que barrou duas vezes mostra a frase própria, os dois textos e o trecho (Spec 34)", () => {
    const tela = telaDaAba(
      corrida(
        [
          {
            type: "send_ai_message",
            status: "skipped",
            detail: {
              reason: "commercial_requires_human_duas_tentativas",
              textos_barrados: ["A consulta fica R$ 300,00.", "Fica R$ 250,00 no pix."],
              trecho: "R$ 250,00",
            },
          },
        ],
        "partial",
      ),
    );

    expect(tela).toContain("This company left prices and negotiation to the team only, and the message written by the AI mentioned that in both attempts: nothing was sent, and the conversation stays with the AI.");
    expect(tela).not.toContain("passou para o atendimento humano");
    expect(tela).toContain("Blocked text: A consulta fica R$ 300,00.");
    expect(tela).toContain("Blocked text: Fica R$ 250,00 no pix.");
    expect(tela).toContain("Excerpt that triggered the safeguard: R$ 250,00");
    expect(tela).not.toContain("commercial_requires_human");
  });

  it("a execução antiga, em que a conversa passou à equipe, mantém a frase que diz isso", () => {
    const tela = telaDaAba(
      corrida(
        [{ type: "send_ai_message", status: "skipped", detail: { reason: "commercial_requires_human", passagem_para_a_equipe: true } }],
        "partial",
      ),
    );

    expect(tela).toContain("it wasn't sent and the conversation was handed to human support.");
    expect(tela).not.toContain("Blocked text:");
  });
});
