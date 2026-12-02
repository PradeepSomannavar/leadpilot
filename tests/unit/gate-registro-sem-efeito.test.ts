import { describe, expect, it } from "vitest";

import { registroSemEfeitoGate, type GateContext } from "@/lib/agent-engine/guardrails/before-send";
import { PACING_DEFAULTS } from "@/lib/agent-engine/pacing/defaults";
import { SPINNING_DEFAULTS } from "@/lib/agent-engine/spinning/defaults";
import {
  criarEfeitoDasEscrituras,
  type DesfechoDaEscrita,
  type EfeitoDasEscrituras,
} from "@/lib/ai/runtime/efeito-das-escritas";

function baseCtx(overrides: Partial<GateContext> = {}): GateContext {
  return {
    now: new Date("2026-10-26T12:00:00Z"),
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


const FAMILY = ["crm_create_lead"] as const;


function coletor(...outcomes: Array<[string, DesfechoDaEscrita]>): EfeitoDasEscrituras {
  const effects = criarEfeitoDasEscrituras();
  for (const [tool, outcome] of outcomes) effects.registrar(tool, outcome);
  return effects;
}


function armed(
  body: string,
  outcomes: Array<[string, DesfechoDaEscrita]> = [],
  tools: readonly string[] = FAMILY,
): GateContext {
  return baseCtx({
    body,
    registro: { active: true, ferramentas: tools, efeitos: coletor(...outcomes) },
  });
}


const PHRASE_MEASUREMENT =
  "Perfeito! Já registrei seu interesse na unidade 2 e a equipe vai te chamar por aqui.";

describe("registrationNoEffectGate — speech only states what exists", () => {
  it("TEST (a): registration FAILED → the speech does not come out stating that it registered", () => {
    const v = registroSemEfeitoGate.evaluate(armed(PHRASE_MEASUREMENT, [["crm_create_lead", "falhou"]]));
    expect(v.pass).toBe(false);
    if (v.pass) throw new Error("inalcançável");
    expect(v.code).toBe("registro_afirmado_sem_efeito");
  });

  it("PROOF (b): registration PRODUCED EFFECT → the same statement continues saying", () => {
    const v = registroSemEfeitoGate.evaluate(
      armed(PHRASE_MEASUREMENT, [["crm_create_lead", "produziu_efeito"]]),
    );
    expect(v.pass).toBe(true);
  });

  it("without the tool having been called in the shift (not_tried) → vetoed, and the teaching nominates `crm_create_lead`", () => {
    const v = registroSemEfeitoGate.evaluate(armed(PHRASE_MEASUREMENT));
    expect(v.pass).toBe(false);
    if (v.pass) throw new Error("inalcançável");
    expect(v.reason).toContain("crm_create_lead");
    expect(v.reason).toContain("You claimed you recorded the interest without having called `crm_create_lead` THIS turn.");


    expect(v.reason).toContain("If you can't record it, say you'll pass it to the team instead of claiming it's done.");
  });

  it("UNCERTAIN record (writing without outcome) → vetoes, and teaching prohibits affirming AND repeating the writing", () => {
    const v = registroSemEfeitoGate.evaluate(armed(PHRASE_MEASUREMENT, [["crm_create_lead", "incerto"]]));
    expect(v.pass).toBe(false);
    if (v.pass) throw new Error("inalcançável");
    expect(v.reason).toContain("You said the interest was recorded, but `crm_create_lead` had NO confirmed outcome this turn:");
    expect(v.reason).toContain("Don't claim success or repeat the write — ask the team to check and tell the customer you'll confirm.");
  });

  it("the trace takes the LABEL, never the body (no PII)", () => {
    const v = registroSemEfeitoGate.evaluate(armed(PHRASE_MEASUREMENT, [["crm_create_lead", "falhou"]]));
    if (v.pass) throw new Error("esperava veto");
    expect(v.detail?.desfecho).toBe("falhou");
    expect(JSON.stringify(v.detail ?? {})).not.toContain("unidade 2");
  });

  it("effect is MONOTONIC: subsequent failure does not delete the record that already exists", () => {

    const effects = criarEfeitoDasEscrituras();
    effects.registrar("crm_create_lead", "produziu_efeito");
    effects.registrar("crm_create_lead", "falhou");
    const v = registroSemEfeitoGate.evaluate(
      baseCtx({ body: PHRASE_MEASUREMENT, registro: { active: true, ferramentas: FAMILY, efeitos: effects } }),
    );
    expect(v.pass).toBe(true);
  });

  it("disarmed: no `registro`, no registration tool, or `active:false` → no-op", () => {
    const effects = criarEfeitoDasEscrituras();
    for (const ctx of [
      baseCtx({ body: PHRASE_MEASUREMENT }),
      baseCtx({ body: PHRASE_MEASUREMENT, registro: { active: false, ferramentas: FAMILY, efeitos: effects } }),
      baseCtx({ body: PHRASE_MEASUREMENT, registro: { active: true, ferramentas: [], efeitos: effects } }),
    ]) {
      expect(registroSemEfeitoGate.evaluate(ctx).pass).toBe(true);
    }
  });

  it("the veto ONLY names the tool that the agent has — never one that he does not have", () => {


    const v = registroSemEfeitoGate.evaluate(armed(PHRASE_MEASUREMENT));
    if (v.pass) throw new Error("esperava veto");
    expect(v.reason).toContain("`crm_create_lead`");
    expect(v.reason).not.toContain("crm_update_lead");
    expect(v.reason).not.toContain("crm_move_lead_stage");
  });
});

describe("recordNoEffectGate — which is NOT record assertion", () => {
  const NOT_STATES = [
    "Ainda não registrei seu interesse — vou passar para a equipe e te confirmo.",
    "Não consegui registrar seu interesse agora, mas já pedi para a equipe te chamar.",
    "Vou registrar seu interesse na unidade 2 e te aviso.",
    "Seu interesse será registrado.",
    "Seu interesse pode ser registrado.",
    "Se eu registrar seu interesse, você prefere que a equipe ligue de manhã?",
    "Registrei sua visita para sábado às 10h.",
    "O sistema registra tudo automaticamente.",
    "O registro do imóvel fica no cartório.",
    "Assim que o registro sair, eu te aviso.",
  ] as const;

  it.each(NOT_STATES)("passa: %s", (body) => {
    expect(registroSemEfeitoGate.evaluate(armed(body)).pass).toBe(true);
  });

  it("denial is by OCCURRENCE: affirming one unit and denying another continues to veto", () => {
    const v = registroSemEfeitoGate.evaluate(
      armed("Registrei seu interesse na unidade 1, mas não registrei o da unidade 2."),
    );
    expect(v.pass).toBe(false);
  });

  it("the measured variants of the family remain vetoed (no effect on the shift)", () => {
    for (const body of [
      "Seu interesse já está registrado no sistema.",
      "Prontinho, cadastrei seu interesse na unidade 2.",
      "Fiz o registro do seu interesse agora.",
      "Acabei de registrar seu interesse no imóvel.",
      "Já deixei registrado o seu interesse na unidade 2.",
    ]) {
      const v = registroSemEfeitoGate.evaluate(armed(body));
      expect(v.pass, `não vetou: ${body}`).toBe(false);
    }
  });

  it("empty body is not an affirmation", () => {
    expect(registroSemEfeitoGate.evaluate(armed("")).pass).toBe(true);
  });
});
