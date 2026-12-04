import { describe, expect, it } from "vitest";

import { detectHumanHandoffRequest } from "@/lib/agent-engine/agent/human-handoff";
import { deveAbrirCasoDoFailsafe } from "@/lib/agent-engine/guardrails/failsafe-do-caso";
import {
  detectHumanHandoffPromise,
  detectHumanPromise,
} from "@/lib/agent-engine/guardrails/human-promise";
import { textoDoAviso, type MotivoDoAviso } from "@/lib/escalacao/aviso-ao-lead";
import { lerFraseDoAvisoConfigurada } from "@/lib/escalacao/frase-do-aviso-configurada";
import { MENSAGENS_NO_RESUMO, montarResumoDoCaso } from "@/lib/escalacao/resumo-do-caso";

const CONVERSATION_NOT = [
  { direction: "outbound", body: "Tem algum dia ou período melhor para o contato?" },
  { direction: "inbound", body: "No" },
] as const;


const PROMISE_OF_RESUME = "Sem problema! Nossa equipe vai te responder outro dia.";

describe("#3725 (a) — short yes/no answer is not a human request", () => {
  it.each([
    "No",
    "não",
    "Não.",
    "Não sei",
    "Depois",
    "Agora não",
    "Não, obrigado",
    "Pode ser",
    "Yes",
    "Ok",
  ])("the order detector does not match %j", (answer) => {
    expect(detectHumanHandoffRequest(answer)).toBe(false);
  });

  it("the 'No' conversation does NOT open a fail-safe case (it does today)", () => {
    expect(lerFraseDoAvisoConfigurada({})).toBeNull();
    expect(
      deveAbrirCasoDoFailsafe({
        mensagens: CONVERSATION_NOT,
        corpo: PROMISE_OF_RESUME,
      }),
    ).toBe(false);
  });

  it("the promise of resumption remains a PROMISE (the gate has to veto it), but it does not open a case", () => {

    expect(detectHumanPromise(PROMISE_OF_RESUME)).toBe(true);

    expect(detectHumanHandoffPromise(PROMISE_OF_RESUME)).toBe(false);
  });

  it("'I want to talk to someone' OPENS fail-safe case", () => {
    expect(
      deveAbrirCasoDoFailsafe({
        mensagens: [
          { direction: "outbound", body: "Tem algum dia ou período melhor para o contato?" },
          { direction: "inbound", body: "quero falar com uma pessoa" },
        ],
        corpo: "Claro! Já estou chamando alguém.",
      }),
    ).toBe(true);
  });

  it("explicit promise of AI OPENS case even without customer request", () => {
    for (const body of [
      "Já encaminhei para a equipe.",
      "Vou transferir para o setor responsável.",
      "Passei seu pedido para um atendente humano agora.",
    ]) {
      expect(
        deveAbrirCasoDoFailsafe({
          mensagens: CONVERSATION_NOT,
          corpo: body,
        }),
        body,
      ).toBe(true);
    }
  });

  it("human offer does not open the case (it's a question, not a promise)", () => {
    expect(
      deveAbrirCasoDoFailsafe({
        mensagens: CONVERSATION_NOT,
        corpo: "Entendi! Quer que eu encaminhe para a equipe?",
      }),
    ).toBe(false);
  });
});

describe("#3725 (b) — case summary comes from conversation", () => {
  const conversation = [
    { direction: "outbound", body: "Tem algum dia ou período melhor para o contato?" },
    { direction: "inbound", body: "No" },
    { direction: "outbound", body: "Sem problema! Nossa equipe te responde outro dia." },
  ];

  it("contains BOTH parts of the conversation", () => {
    const summary = montarResumoDoCaso(conversation, "promessa de humano sem caso aberto");
    expect(summary).toContain("Client: No");
    expect(summary).toContain("Support: Tem algum dia ou período melhor para o contato?");
    expect(summary).toContain("Nossa equipe te responde outro dia");
  });

  it("It's not the AI's last line repeated", () => {
    const summary = montarResumoDoCaso(conversation, "promessa de humano sem caso aberto");
    expect(summary).not.toBe(conversation[2]!.body);
    expect(summary.trim().startsWith("Sem problema!")).toBe(false);
  });

  it("keep the reason in your HEAD and respect the statement message window", () => {
    const long = Array.from({ length: 12 }, (_, i) => ({
      direction: i % 2 === 0 ? "inbound" : "outbound",
      body: `fala ${i}`,
    }));
    const summary = montarResumoDoCaso(long, "a IA prometeu humano sem caso aberto");


    expect(summary.split("\n").slice(0, 2)).toEqual([
      "Customer's last message: fala 10",
      "Reason: a IA prometeu humano sem caso aberto",
    ]);
    expect(summary).not.toContain("fala 0");
    const extrato = summary.split("\n\n")[1] ?? "";
    expect(extrato.split("\n").filter((l) => l.includes(": fala"))).toHaveLength(
      MENSAGENS_NO_RESUMO,
    );
  });
});

describe("#3725 (c) — warning phrase: human default and overridden by configuration", () => {
  const REASONS: readonly MotivoDoAviso[] = ["outro", "pediu_humano", "orcamento_de_ia"];

  it("the pattern no longer carries the robotic phrase, in any reason or lead", () => {
    const texts = REASONS.flatMap((reason) =>
      Array.from({ length: 40 }, (_, i) =>
        textoDoAviso(reason, { disponiveis: 1, total: 1 } as never, `lead-${i}`),
      ),
    );
    for (const t of texts) expect(t).not.toContain("Prefiro não arriscar");
  });

  it("agent configuration overwrites entire sentence", () => {
    const config = { aviso_de_handoff: "  Já chamei o time,  pode ficar tranquilo!  " };
    const phrase = lerFraseDoAvisoConfigurada(config);
    expect(phrase).toBe("Já chamei o time, pode ficar tranquilo!");
    expect(textoDoAviso("outro", { disponiveis: 1, total: 1 } as never, "lead-1", "pt-BR", phrase)).toBe(
      "Já chamei o time, pode ficar tranquilo!",
    );
  });

  it("invalid configuration does not become a sentence: the default remains valid", () => {
    for (const config of [
      null,
      {},
      { aviso_de_handoff: "" },
      { aviso_de_handoff: "  " },
      { aviso_de_handoff: "..." },
      { aviso_de_handoff: "x".repeat(400) },
      { aviso_de_handoff: 42 },
    ]) {
      expect(lerFraseDoAvisoConfigurada(config), JSON.stringify(config)).toBeNull();
    }
    expect(textoDoAviso("outro", null, "lead-1", "pt-BR", null)).not.toBe("");
  });
});
