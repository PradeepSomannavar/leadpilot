import { describe, expect, it } from "vitest";

import fs from "node:fs";
import path from "node:path";

import {
  casePromiseGate,
  type GateContext,
} from "@/lib/agent-engine/guardrails/before-send";
import { parsePromiseClassification } from "@/lib/agent-engine/guardrails/promise/semantic";

function comCtx(body: string, extra: Partial<GateContext> = {}) {
  return {
    body,
    casesEnabled: true,
    hasOpenCase: false,
    openedCaseThisTurn: false,
    ...extra,
  } as never;
}

function comCtxSemantico(body: string, extra: Partial<GateContext> = {}) {
  return {
    body,
    casesEnabled: true,
    hasOpenCase: false,
    openedCaseThisTurn: false,
    semanticPromise: {
      isPromise: false,
      suspectPhrase: null,
      prometeuRetornoHumano: true,
      retornoSoDoAssistente: false,
    },
    ...extra,
  } as never;
}

const frasesQuePrometemRetorno = [
  "Vou encaminhar as informações do site imobiliário para análise e te retorno com a proposta.",
  "Vou encaminhar as informações para a equipe e te retorno com a proposta.",
  "Vou encaminhar para o responsável e te retorno.",
  "Vou analisar e te retorno com a proposta.",
  "Te retorno com a proposta em breve.",
  "Vou levar isso para avaliação interna e te dou um retorno.",
  "Vou passar para o setor comercial montar o orçamento.",
];

const INDICES_QUE_O_LEXICO_PEGA = new Set([2, 6]);

const falasInocentes = [
  "Bom dia! Como posso ajudar?",
  "Nosso horário é de segunda a sexta, das 8h às 18h.",
  "Qual prazo você julga ideal?",
  "Consigo te oferecer quinta às 14h ou sexta às 10h.",
];

describe("cerca prometer de ponta a ponta", () => {
  it.each(frasesQuePrometemRetorno)(
    "COM a camada semântica, VETA sem caso aberto: %s",
    (frase) => {
      const verdict = casePromiseGate.evaluate(comCtxSemantico(frase));
      expect(verdict.pass).toBe(false);
      if (!verdict.pass) {
        expect(verdict.code).toBe("case_promise_without_case");
      }
    },
  );

  it.each(frasesQuePrometemRetorno.map((frase, i) => [i, frase] as const))(
    "SEM a camada semântica o vazamento VOLTA — só o léxico veta (índice %i): %s",
    (i, frase) => {
      const verdict = casePromiseGate.evaluate(comCtx(frase));
      if (INDICES_QUE_O_LEXICO_PEGA.has(i)) {
        expect(verdict.pass, `a frase ${i} deveria ser vetada pelo léxico`).toBe(false);
        if (!verdict.pass) {
          expect(verdict.code).toBe("case_promise_without_case");
        }
      } else {
        expect(
          verdict.pass,
          `a frase ${i} vaza sem a camada semântica — reabrir isto exige decisão de produto`,
        ).toBe(true);
      }
    },
  );

  it.each(falasInocentes)(
    "CONTROLE — não veta fala inocente: %s",
    (frase) => {
      const verdict = casePromiseGate.evaluate(comCtx(frase));
      expect(verdict.pass).toBe(true);
    },
  );

  it.each(frasesQuePrometemRetorno)(
    "com caso já aberto, nenhuma é vetada: %s",
    (frase) => {
      const verdict = casePromiseGate.evaluate(comCtx(frase, { hasOpenCase: true }));
      expect(verdict.pass).toBe(true);
    },
  );

  it("o campo semântico é OPCIONAL — sem ele, o gate cai no léxico", () => {
    const fraseQueOLexicoPega = frasesQuePrometemRetorno[2]!;
    const fraseQueOLexicoNaoPega = frasesQuePrometemRetorno[0]!;

    const verdictVeta = casePromiseGate.evaluate(comCtx(fraseQueOLexicoPega));
    expect(verdictVeta.pass).toBe(false);

    const verdictPassa = casePromiseGate.evaluate(comCtx(fraseQueOLexicoNaoPega));
    expect(verdictPassa.pass).toBe(true);
  });
});

describe("cerca prometer — follow-up agendado como destino (opção a)", () => {
  const AGENDADO = { followup: { disponivel: true, agendadoNesteTurno: true } };
  const SEM_AGENDAR = { followup: { disponivel: true, agendadoNesteTurno: false } };
  const veredito = (prometeu: boolean, soDoAssistente: boolean) => ({
    semanticPromise: {
      isPromise: false,
      suspectPhrase: null,
      prometeuRetornoHumano: prometeu,
      retornoSoDoAssistente: soDoAssistente,
    },
  });
  const ctx = (body: string, extra: Partial<GateContext>) =>
    ({ body, casesEnabled: true, hasOpenCase: false, openedCaseThisTurn: false, ...extra }) as never;

  it.each([
    "Vou encaminhar as informações para a equipe e te retorno com a proposta.",
    "Vou encaminhar as informações do site imobiliário para análise e te retorno com a proposta.",
  ])("(i) promessa da EMPRESA + follow-up agendado continua VETADA, sem citar follow-up: %s", (frase) => {
    const v = casePromiseGate.evaluate(ctx(frase, { ...veredito(true, false), ...AGENDADO }));
    expect(v.pass).toBe(false);
    if (!v.pass) {
      expect(v.code).toBe("case_promise_without_case");
      expect(v.reason).toContain("open_human_case");
      expect(v.reason).not.toContain("schedule_followup");
    }
  });

  const FRASE_DO_ASSISTENTE = "Combinado! Te retorno amanhã de manhã.";

  it("(ii) promessa do ASSISTENTE + follow-up agendado PASSA", () => {
    const v = casePromiseGate.evaluate(ctx(FRASE_DO_ASSISTENTE, { ...veredito(true, true), ...AGENDADO }));
    expect(v.pass).toBe(true);
  });

  it("(iii) a mesma frase SEM follow-up é vetada e oferece as duas saídas", () => {
    const v = casePromiseGate.evaluate(ctx(FRASE_DO_ASSISTENTE, { ...veredito(true, true), ...SEM_AGENDAR }));
    expect(v.pass).toBe(false);
    if (!v.pass) {
      expect(v.reason).toContain("schedule_followup");
      expect(v.reason).toContain("open_human_case");
    }
  });

  it("(iii-b) agente SEM a tool de follow-up: o veto não ensina uma tool que ele não tem", () => {
    const v = casePromiseGate.evaluate(
      ctx(FRASE_DO_ASSISTENTE, {
        ...veredito(true, true),
        followup: { disponivel: false, agendadoNesteTurno: false },
      }),
    );
    expect(v.pass).toBe(false);
    if (!v.pass) expect(v.reason).not.toContain("schedule_followup");
  });

  it.each([
    ["sem o campo novo", '{"isPromise": false, "suspectPhrase": null, "prometeuRetornoHumano": true}'],
    [
      "campo com tipo trocado",
      '{"isPromise": false, "suspectPhrase": null, "prometeuRetornoHumano": true, "retornoSoDoAssistente": "true"}',
    ],
  ])("(iv) classificador %s + follow-up agendado: o veto se mantém", (_rotulo, saida) => {
    const semanticPromise = parsePromiseClassification(saida, FRASE_DO_ASSISTENTE);
    const v = casePromiseGate.evaluate(ctx(FRASE_DO_ASSISTENTE, { semanticPromise, ...AGENDADO }));
    expect(v.pass).toBe(false);
  });

  it("(iv) parse falho: o follow-up agendado não muda o veredito de nenhuma das sete frases", () => {
    for (const frase of [...frasesQuePrometemRetorno, FRASE_DO_ASSISTENTE]) {
      const semanticPromise = parsePromiseClassification("desculpe, não consegui", frase);
      const com = casePromiseGate.evaluate(ctx(frase, { semanticPromise, ...AGENDADO }));
      const sem = casePromiseGate.evaluate(ctx(frase, { semanticPromise, ...SEM_AGENDAR }));
      expect(com.pass, frase).toBe(sem.pass);
    }
    // E a frase que o léxico pega segue vetada, com o follow-up agendado.
    const lexico = frasesQuePrometemRetorno[2]!;
    const semanticPromise = parsePromiseClassification("desculpe, não consegui", lexico);
    expect(casePromiseGate.evaluate(ctx(lexico, { semanticPromise, ...AGENDADO })).pass).toBe(false);
  });

  it("(v) frase que o LÉXICO pega + follow-up agendado continua vetada, mesmo se o modelo errar", () => {
    // O classificador diz "só o assistente" — e erra: a frase nomeia o responsável.
    // O léxico só casa alvo humano explícito, então ele vence o modelo aqui.
    const frase = frasesQuePrometemRetorno[2]!;
    const v = casePromiseGate.evaluate(ctx(frase, { ...veredito(true, true), ...AGENDADO }));
    expect(v.pass).toBe(false);
    if (!v.pass) expect(v.reason).not.toContain("schedule_followup");
  });

  it("fiação: o turno marca o follow-up só DEPOIS de o agendamento dar certo, e o passa ao gate", () => {
    const fonte = fs.readFileSync(path.join(process.cwd(), "lib/agent-engine/agent/inbound-turn.ts"), "utf8");
    const bloco = fonte.slice(fonte.indexOf("rawTools.schedule_followup = tool("));
    const falha = bloco.indexOf("if (!res.ok)");
    const marca = bloco.indexOf("followupAgendadoNesteTurno = true");
    expect(falha).toBeGreaterThan(-1);
    expect(marca).toBeGreaterThan(falha);
    expect(fonte).toMatch(/agendadoNesteTurno:\s*followupAgendadoNesteTurno/);
  });
});

describe("cerca prometer — retorno do PRÓPRIO assistente pelo léxico (issue #2916)", () => {
  const AGENDADO = { followup: { disponivel: true, agendadoNesteTurno: true } };
  const SEM_AGENDAR = { followup: { disponivel: true, agendadoNesteTurno: false } };
  const ctx = (body: string, extra: Partial<GateContext> = {}) =>
    ({ body, casesEnabled: true, hasOpenCase: false, openedCaseThisTurn: false, ...extra }) as never;

  /** O caso MEDIDO da issue — o cliente pediu "pode ser daqui a duas horas". */
  const CASO_MEDIDO = "Combinado, retomamos daqui a duas horas.";

  const FAMILIA = [
    CASO_MEDIDO,
    "Combinado! Te chamo mais tarde.",
    "Perfeito, volto a falar com você depois.",
    "A gente se fala mais tarde, então.",
  ];

  it("veta o CASO MEDIDO da issue sem follow-up agendado (o defeito)", () => {
    const v = casePromiseGate.evaluate(ctx(CASO_MEDIDO, SEM_AGENDAR));
    expect(v.pass).toBe(false);
    if (!v.pass) {
      expect(v.code).toBe("case_promise_without_case");
      expect(v.reason).toContain("schedule_followup");
    }
  });

  it.each(FAMILIA)("veta a família do léxico sem follow-up agendado: %s", (frase) => {
    const v = casePromiseGate.evaluate(ctx(frase, SEM_AGENDAR));
    expect(v.pass).toBe(false);
    if (!v.pass) {
      expect(v.code).toBe("case_promise_without_case");
      expect(v.reason).toContain("schedule_followup");
    }
  });

  it.each(FAMILIA)("PASSA quando o follow-up foi agendado no turno: %s", (frase) => {
    expect(casePromiseGate.evaluate(ctx(frase, AGENDADO)).pass).toBe(true);
  });

  it("agente SEM a tool de follow-up: o veto não ensina uma tool que ele não tem", () => {
    const v = casePromiseGate.evaluate(
      ctx(CASO_MEDIDO, { followup: { disponivel: false, agendadoNesteTurno: false } }),
    );
    expect(v.pass).toBe(false);
    if (!v.pass) expect(v.reason).not.toContain("schedule_followup");
  });

  it.each([
    "Consigo te oferecer quinta às 14h ou sexta às 10h.",
    "Bom dia! Como posso ajudar?",
    "Qual prazo você julga ideal?",
    "Quer retomar de onde paramos?",
    "Vamos retomar o agendamento: prefere segunda ou terça?",
  ])("CONTROLE — fala inocente segue passando: %s", (frase) => {
    expect(casePromiseGate.evaluate(ctx(frase, SEM_AGENDAR)).pass).toBe(true);
  });

  it.each([
    // A promessa de retorno de CONTEÚDO é do classificador SEMÂNTICO — o léxico novo NÃO
    // a cobre. Sem o semântico, ela segue passando (é a fronteira congelada no caso 1B).
    "Te retorno com a proposta em breve.",
    "Vou encaminhar as informações do site imobiliário para análise e te retorno com a proposta.",
  ])("CONTROLE — promessa de CONTEÚDO não é do léxico novo (segue com o semântico): %s", (frase) => {
    expect(casePromiseGate.evaluate(ctx(frase, SEM_AGENDAR)).pass).toBe(true);
  });

  it("fronteira: alvo humano E retorno do assistente na MESMA frase → o veto pede CASO", () => {
    const frase = "Vou encaminhar para a equipe e retomamos daqui a duas horas.";
    const v = casePromiseGate.evaluate(ctx(frase, SEM_AGENDAR));
    expect(v.pass).toBe(false);
    if (!v.pass) {
      expect(v.code).toBe("case_promise_without_case");
      expect(v.reason).toContain("open_human_case");
      expect(v.reason).not.toContain("schedule_followup");
    }
  });

  it("resíduo do #2916: casesEnabled=false NÃO libera o retorno do assistente sem follow-up", () => {
    const v = casePromiseGate.evaluate(ctx(CASO_MEDIDO, { ...SEM_AGENDAR, casesEnabled: false }));
    expect(v.pass).toBe(false);
    if (!v.pass) {
      expect(v.code).toBe("followup_promise_without_followup");
      expect(v.reason).toContain("schedule_followup");
    }
  });

  it("resíduo do #2916: casesEnabled=false com o retorno AGENDADO passa", () => {
    const v = casePromiseGate.evaluate(ctx(CASO_MEDIDO, { ...AGENDADO, casesEnabled: false }));
    expect(v.pass).toBe(true);
  });

  it("curto-circuitos seguem valendo para o léxico novo: caso JÁ aberto PASSA", () => {
    const v = casePromiseGate.evaluate(ctx(CASO_MEDIDO, { ...SEM_AGENDAR, hasOpenCase: true }));
    expect(v.pass).toBe(true);
    const v2 = casePromiseGate.evaluate(ctx(CASO_MEDIDO, { ...SEM_AGENDAR, openedCaseThisTurn: true }));
    expect(v2.pass).toBe(true);
  });
});
