import { render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { ActivityTab } from "@/app/app/webhooks/_components/ActivityTab";
import type { AutomationRuleRunRow } from "@/hooks/webhooks/useAutomationRules";

const state = vi.hoisted(() => ({ runs: [] as unknown[] }));

vi.mock("@/hooks/webhooks/useAutomationRules", () => ({
  useAutomationRuns: () => ({
    data: { data: state.runs },
    isLoading: false,
    refetch: vi.fn(),
    isRefetching: false,
  }),
  useResendAutomationRun: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (text: string) => text }));
vi.mock("@/hooks/i18n/useLocaleDeData", () => ({
  useLocaleDeData: () => undefined,
  useTagDeIdioma: () => "pt-BR",
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));

function race(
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

function screenOfTab(run: AutomationRuleRunRow): string {
  state.runs = [run];
  render(<ActivityTab />);
  return document.body.textContent ?? "";
}


const CODE_RAW = /(membro_indeterminado|user_not_in_org|invalid_owner|missing_config|missing_input)/;

describe("Activity tab: the reason for stopping arrives in Portuguese, with technical details", () => {
  it("member query failure tells the reason, not the raw code", () => {
    const screen = screenOfTab(
      race([
        {
          type: "assign_owner",
          status: "failed",
          error: "membro_indeterminado",
          detail: { reason: "membro_indeterminado", erro: "TypeError: fetch failed" },
        },
      ]),
    );


    expect(screen).toContain("We couldn't tell who handles this contact:");

    expect(screen).not.toMatch(CODE_RAW);
  });

  it("the error detail appears LABELED and AFTER the sentence", () => {
    const screen = screenOfTab(
      race([
        {
          type: "assign_owner",
          status: "failed",
          error: "membro_indeterminado",
          detail: { reason: "membro_indeterminado", erro: "TypeError: fetch failed" },
        },
      ]),
    );

    expect(screen).toContain("Technical detail:");
    expect(screen).toContain("TypeError: fetch failed");

    expect(screen.indexOf("Não deu para saber quem atende")).toBeLessThan(
      screen.indexOf("Technical detail:"),
    );
  });

  it("the failure that only brings `error` (without any details) also gets a sentence", () => {


    const screen = screenOfTab(
      race([{ type: "assign_owner", status: "failed", error: "user_not_in_org" }]),
    );

    expect(screen).toContain("The person chosen as the owner isn't an agent on this team.");
    expect(screen).not.toMatch(CODE_RAW);
  });

  it("the reason why the action was skipped also comes out in Portuguese", () => {
    const screen = screenOfTab(
      race([{ type: "add_tag", status: "skipped", detail: { reason: "no_tags" } }], "partial"),
    );

    expect(screen).toContain("This action has no tag selected.");
    expect(screen).not.toMatch(CODE_RAW);
  });

  it("the action that was successful does not win a technical line", () => {
    const screen = screenOfTab(
      race([{ type: "add_tag", status: "success", detail: { added: [] } }], "success"),
    );

    expect(screen).not.toContain("Technical detail:");
  });

  it("reason that the guard doesn't know still appears (code is better than silence)", () => {
    const screen = screenOfTab(
      race([{ type: "add_tag", status: "skipped", detail: { reason: "motivo_ainda_sem_frase" } }], "partial"),
    );

    expect(screen).toContain("motivo_ainda_sem_frase");
  });

  it("the rotation's turn comes out of the translatable template, with name and position pasted afterwards (#2041)", () => {
    const screen = screenOfTab(
      race([{ type: "assign_owner", status: "success", detail: { user_id: "u-1", posicao: 2, nome: "Ana" } }], "success"),
    );

    expect(screen).toContain("Ana's turn, position 2 in the rotation queue.");
  });

  it("the automation that has been blocked twice shows the sentence itself, the two texts and the excerpt (Spec 34)", () => {
    const screen = screenOfTab(
      race(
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

    expect(screen).toContain("This company left prices and negotiation to the team only, and the message written by the AI mentioned that in both attempts: nothing was sent, and the conversation stays with the AI.");
    expect(screen).not.toContain("passou para o atendimento humano");
    expect(screen).toContain("Blocked text: A consulta fica R$ 300,00.");
    expect(screen).toContain("Blocked text: Fica R$ 250,00 no pix.");
    expect(screen).toContain("Excerpt that triggered the safeguard: R$ 250,00");
    expect(screen).not.toContain("commercial_requires_human");
  });

  it("the old execution, in which the conversation passed to the team, keeps the phrase that says this", () => {
    const screen = screenOfTab(
      race(
        [{ type: "send_ai_message", status: "skipped", detail: { reason: "commercial_requires_human", passagem_para_a_equipe: true } }],
        "partial",
      ),
    );

    expect(screen).toContain("it wasn't sent and the conversation was handed to human support.");
    expect(screen).not.toContain("Blocked text:");
  });
});
