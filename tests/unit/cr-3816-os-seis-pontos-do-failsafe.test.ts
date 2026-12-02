import { describe, expect, it } from "vitest";

import { casePromiseGate, type GateContext } from "@/lib/agent-engine/guardrails/before-send";
import { deveAbrirCasoDoFailsafe } from "@/lib/agent-engine/guardrails/failsafe-do-caso";
import {
  detectHumanHandoffPromise,
  detectHumanPromise,
} from "@/lib/agent-engine/guardrails/human-promise";
import { detectarPromessaDeRetornoDoAssistente } from "@/lib/agent-engine/guardrails/retorno-do-assistente";
import { agentConfigPatchSchema } from "@/lib/ai/guardrails-schema";
import { montarResumoDoCaso } from "@/lib/escalacao/resumo-do-caso";
import { PACING_DEFAULTS } from "@/lib/agent-engine/pacing/defaults";
import { SPINNING_DEFAULTS } from "@/lib/agent-engine/spinning/defaults";

function baseCtx(overrides: Partial<GateContext> = {}): GateContext {
  return {
    now: new Date("2026-11-02T12:00:00Z"),
    body: "",
    optedOut: false,
    provider: "waha",
    pacing: {
      knobs: PACING_DEFAULTS,
      state: { lastSentAt: null, sentToday: 0, numberActivatedAt: null },
      crmDailyLimit: null,
    },
    spinning: { knobs: SPINNING_DEFAULTS, window: [] },
    promise: { table: null },
    semanticPromise: null,
    disclosure: { template: null, isFirstOutbound: false, mode: "inject" },
    lgpd: null,
    casesEnabled: false,
    hasOpenCase: false,
    openedCaseThisTurn: false,
    ...overrides,
  };
}


const PHRASE_OF_TEAM = "Nossa equipe vai te responder em breve.";


const RESUME_DO_NOT = "Sem problema! Nossa equipe vai te responder outro dia.";

const CONVERSATION_NOT = [
  { direction: "outbound", body: "Tem algum dia ou período melhor para o contato?" },
  { direction: "inbound", body: "No" },
] as const;

describe("point 1 — `soRetornoDeHumano` is follow-up destination in both places", () => {
  it("(1a) RETURN BRANCH: with DISCONTINUED cases and no return scheduled, vetoes and teaches follow-up", () => {
    const v = casePromiseGate.evaluate(
      baseCtx({
        body: PHRASE_OF_TEAM,
        casesEnabled: false,
        followup: { disponivel: true, agendadoNesteTurno: false },
      }),
    );
    expect(v).toMatchObject({ pass: false, code: "followup_promise_without_followup" });
  });

  it("(1a-control) RETURN BRANCH: with cases OFF and the return SCHEDULED, passes", () => {
    const v = casePromiseGate.evaluate(
      baseCtx({
        body: PHRASE_OF_TEAM,
        casesEnabled: false,
        followup: { disponivel: true, agendadoNesteTurno: true },
      }),
    );
    expect(v.pass).toBe(true);
  });

  it("(1b) RETURN PASS BY `agendadoNesteTurno`: with cases ON, the return of the team already scheduled passes", () => {
    const v = casePromiseGate.evaluate(
      baseCtx({
        body: RESUME_DO_NOT,
        casesEnabled: true,
        followup: { disponivel: true, agendadoNesteTurno: true },
      }),
    );
    expect(v).toEqual({ pass: true });
  });

  it("(1b-control) the same return WITHOUT being scheduled remains vetoed (the invariant has not relaxed)", () => {
    const v = casePromiseGate.evaluate(
      baseCtx({
        body: RESUME_DO_NOT,
        casesEnabled: true,
        followup: { disponivel: true, agendadoNesteTurno: false },
      }),
    );
    expect(v).toMatchObject({ pass: false, code: "case_promise_without_case" });
  });

  it("(1c) the AÇÃO family didn't win the ticket: 'I've already forwarded it to the team' continues demanding CASE", () => {
    const v = casePromiseGate.evaluate(
      baseCtx({
        body: "Já encaminhei para a equipe.",
        casesEnabled: true,
        followup: { disponivel: true, agendadoNesteTurno: true },
      }),
    );
    expect(v).toMatchObject({ pass: false, code: "case_promise_without_case" });
  });
});

describe("point 2 — the fail-safe rule: a message with a person sign is enough", () => {
  const BODY_OF_RESUME = RESUME_DO_NOT;

  it("(2a) NO customer messages with person sign: DO NOT open", () => {
    for (const conversation of [
      CONVERSATION_NOT,
      [
        { direction: "outbound", body: "Qual seu nome?" },
        { direction: "inbound", body: "Maria" },
      ],
      [
        { direction: "outbound", body: "Posso mandar o catálogo?" },
        { direction: "inbound", body: "Pode, obrigado" },
      ],
    ]) {
      expect(
        deveAbrirCasoDoFailsafe({ mensagens: conversation, corpo: BODY_OF_RESUME }),
        JSON.stringify(conversation),
      ).toBe(false);
    }
  });

  it("(2b) A message with a person sign (the 22 out of 24 that the maintainer measured) OPENS", () => {
    const orders = [
      "preciso de um humano",
      "quero falar com o gerente",
      "atendente",
      "pessoa real",
      "vou no procon se ninguém me atender",
      "me chama no whatsapp de alguém do time",
      "tem como falar com o supervisor?",
    ];
    for (const order of orders) {
      expect(
        deveAbrirCasoDoFailsafe({
          mensagens: [
            { direction: "outbound", body: "Tem algum dia ou período melhor para o contato?" },
            { direction: "inbound", body: order },
          ],
          corpo: BODY_OF_RESUME,
        }),
        order,
      ).toBe(true);
    }
  });

  it("(2c) the signal can be in ANY message in the demand, not just the last one", () => {
    expect(
      deveAbrirCasoDoFailsafe({
        mensagens: [
          { direction: "inbound", body: "quero falar com um atendente de verdade" },
          { direction: "outbound", body: "Claro! Antes, me conta o que você precisa." },
          { direction: "inbound", body: "No" },
        ],
        corpo: BODY_OF_RESUME,
      }),
    ).toBe(true);
  });

  it("(2d) the signal is only valid coming from the CLIENT — the AI's speech does not open a case alone", () => {
    expect(
      deveAbrirCasoDoFailsafe({
        mensagens: [
          { direction: "outbound", body: "Vou pedir para um atendente humano te ligar." },
          { direction: "inbound", body: "Ok" },
        ],
        corpo: BODY_OF_RESUME,
      }),
    ).toBe(false);
  });

  it("(2e) AI's explicit promise of ACTION keeps opening case even without request", () => {
    expect(
      deveAbrirCasoDoFailsafe({
        mensagens: CONVERSATION_NOT,
        corpo: "Já encaminhei para a equipe.",
      }),
    ).toBe(true);
  });
});

describe("point 3 — `atender`, `assumir` and `entrar em contato` are person signs (ACTION)", () => {
  it.each([
    "Uma pessoa da equipe vai te atender agora.",
    "Nosso time vai assumir a partir daqui.",
    "A equipe vai entrar em contato com você.",
    "O responsável vai te atender em instantes.",
  ])("%j counts as a ticket (ACTION family)", (phrase) => {
    expect(detectHumanHandoffPromise(phrase)).toBe(true);

    expect(detectHumanPromise(phrase)).toBe(true);
  });

  it("the RETORNO family was not robbed: 'they will answer you another day' does not become a ticket", () => {
    expect(detectHumanHandoffPromise(RESUME_DO_NOT)).toBe(false);
    expect(detectHumanHandoffPromise(PHRASE_OF_TEAM)).toBe(false);
  });
});

describe("point 4 — the summary opens with the client's LAST statement, with the reason", () => {
  const REASON = "the AI promised a human without an open case (guardrail fail-safe)";
  const CONVERSATION = [
    { direction: "outbound", body: "Oi, bom dia! Sou a assistente virtual da Acme." },
    { direction: "inbound", body: "Bom dia" },
    { direction: "outbound", body: "Tem algum dia ou período melhor para o contato?" },
    { direction: "inbound", body: "No" },
    { direction: "inbound", body: "Pode ser quinta às 10h? Preciso resolver isso essa semana." },
  ] as const;

  it("(4a) the first 160 characters — the cut off of the team notice — contain the last line", () => {
    const summary = montarResumoDoCaso(CONVERSATION, REASON);
    expect(summary.slice(0, 160)).toContain("Pode ser quinta às 10h?");
    expect(summary.slice(0, 160)).not.toContain("Sou a assistente virtual");
  });

  it("(4b) the reason for the opening also fits into the cut", () => {
    const summary = montarResumoDoCaso(CONVERSATION, REASON);
    expect(summary.slice(0, 160)).toContain("Reason");
    expect(summary.slice(0, 160)).toContain("promised a human");
  });

  it("(4c) the complete statement continues in the same field — this is what the Center shows", () => {
    const summary = montarResumoDoCaso(CONVERSATION, REASON);
    expect(summary).toContain("Support: Oi, bom dia! Sou a assistente virtual da Acme.");
    expect(summary).toContain("Client: Bom dia");
    expect(summary).toContain("Support: Tem algum dia ou período melhor para o contato?");
    expect(summary).toContain(`Reason: ${REASON}`);
  });

  it("(4d) without the client's speech, the summary doesn't come up with ideas: just the reason", () => {
    const summary = montarResumoDoCaso(
      [{ direction: "outbound", body: "Falamos em breve." }],
      REASON,
    );
    expect(summary.startsWith("Reason:")).toBe(true);
  });
});

describe("point 5 — the proper phrase enters the PATCH SCHEMA (the screen has its own test)", () => {
  it("agent PATCH accepts and PRESERVES `aviso_de_handoff`", () => {
    const patch = agentConfigPatchSchema.parse({
      aviso_de_handoff: "Já chamei o time, pode ficar tranquilo!",
    });
    expect(patch).toEqual({ aviso_de_handoff: "Já chamei o time, pode ficar tranquilo!" });
  });

  it("clearing the phrase is possible (`null`) and empty config does not invent key", () => {
    expect(agentConfigPatchSchema.parse({ aviso_de_handoff: null })).toEqual({
      aviso_de_handoff: null,
    });
    expect(agentConfigPatchSchema.parse({})).toEqual({});
  });
});

describe("point 6 — the new case of #3856: the team phrase with `casesEnabled=false`", () => {
  it("(6a) return detector pattern matches REAL TEXT", () => {
    for (const phrase of [
      PHRASE_OF_TEAM,
      "A equipe vai te responder em breve.",
      "Nosso time vai te dar um retorno em breve.",
      "Nossa equipe vai te responder ainda hoje.",
    ]) {
      expect(detectarPromessaDeRetornoDoAssistente(phrase), phrase).toBe(true);
    }
  });

  it("(6b) OFF cases, without scheduled follow-up: the text does not escape, it is vetoed with teaching", () => {
    const v = casePromiseGate.evaluate(
      baseCtx({
        body: PHRASE_OF_TEAM,
        casesEnabled: false,
        followup: { disponivel: true, agendadoNesteTurno: false },
      }),
    );
    expect(v).toMatchObject({ pass: false, code: "followup_promise_without_followup" });
  });

  it("(6c) OFF cases, SCHEDULED follow-up: the sentence passes (the destination exists)", () => {
    const v = casePromiseGate.evaluate(
      baseCtx({
        body: PHRASE_OF_TEAM,
        casesEnabled: false,
        followup: { disponivel: true, agendadoNesteTurno: true },
      }),
    );
    expect(v.pass).toBe(true);
  });

  it("(6d) LINKED cases: the same sentence was already vetoed and requests case/follow-up (closed asymmetry)", () => {
    const v = casePromiseGate.evaluate(
      baseCtx({
        body: PHRASE_OF_TEAM,
        casesEnabled: true,
        followup: { disponivel: true, agendadoNesteTurno: false },
      }),
    );
    expect(v).toMatchObject({ pass: false, code: "case_promise_without_case" });
  });

  it("(6e) agent WITHOUT the return tool: the veto does not teach a tool he does not have", () => {
    const v = casePromiseGate.evaluate(
      baseCtx({
        body: PHRASE_OF_TEAM,
        casesEnabled: false,
        followup: { disponivel: false, agendadoNesteTurno: false },
      }),
    );
    expect(v.pass).toBe(false);
    expect((v as { reason?: string }).reason ?? "").not.toContain("schedule_followup");
  });
});
