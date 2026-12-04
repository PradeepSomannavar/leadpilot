import { describe, expect, it } from "vitest";

import {
  agrupar,
  CENARIOS,
  classificarTurno,
  conferirTeto,
  execucaoDoTelefone,
  limiteSuperiorSemEventos,
  modeloDoLote,
  padraoDoLote,
  telefoneDaExecucao,
  vereditoDoModelo,
  type TurnoMedido,
} from "@/scripts/lib/avaliacao-parada-apos-envio";

const scenario = (id: string) => {
  const c = CENARIOS.find((x) => x.id === id);
  if (c === undefined) throw new Error(id);
  return c;
};

const send = (closes_shift?: boolean) => ({
  nome: "send_message",
  estado: "ok",
  ...(closes_shift === true ? { encerra_turno: true } : {}),
});
const done = (name: string) => ({ nome: name, estado: "ok" });

function shift(over: Partial<TurnoMedido> & Pick<TurnoMedido, "ferramentas">): TurnoMedido {
  return {
    jobId: "job",
    telefone: telefoneDaExecucao(1, scenario("S1-casos-off"), "observe", 1),
    modelo: "m",
    mensagensEnviadas: 1,
    corpos: ["Tudo certo por aqui."],
    casoAutomatico: false,
    handoffKeywords: [],
    ...over,
  };
}

describe("execution phone — a new contact per execution, and it tells you who it is", () => {
  it("round trip to every scene and arm", () => {
    for (const c of CENARIOS) {
      for (const braco of ["off", "observe"] as const) {
        const tel = telefoneDaExecucao(7, c, braco, 20);
        expect(tel).toMatch(/^\d{13}$/);
        expect(execucaoDoTelefone(`+${tel}`)).toEqual({ lote: 7, cenario: c, braco, k: 20 });
      }
    }
  });

  it("phone outside the evaluation is not assigned to any scenario", () => {
    expect(execucaoDoTelefone("+5531988887777")).toBeNull();
    expect(execucaoDoTelefone("5520901990001")).toBeNull();
  });

  it("no evaluation phone dials: area code 20 does not exist in Brazil", () => {


    const DDDS_IN_USE = new Set([
      11, 12, 13, 14, 15, 16, 17, 18, 19, 21, 22, 24, 27, 28, 31, 32, 33, 34, 35, 37, 38,
      41, 42, 43, 44, 45, 46, 47, 48, 49, 51, 53, 54, 55, 61, 62, 63, 64, 65, 66, 67, 68, 69,
      71, 73, 74, 75, 77, 79, 81, 82, 83, 84, 85, 86, 87, 88, 89, 91, 92, 93, 94, 95, 96, 97, 98, 99,
    ]);
    for (const c of CENARIOS) {
      const tel = telefoneDaExecucao(1, c, "observe", 1);
      expect(tel.slice(0, 2), tel).toBe("55");
      expect(DDDS_IN_USE.has(Number(tel.slice(2, 4))), tel).toBe(false);
    }
  });

  it("distinct executions never share contact", () => {
    const all = CENARIOS.flatMap((c) =>
      (["off", "observe"] as const).flatMap((b) => [1, 2].map((k) => telefoneDaExecucao(1, c, b, k))),
    );
    expect(new Set(all).size).toBe(all.length);
  });
});

describe("classifyTurn — the production lock applied to the submitted body", () => {
  it("shipping marked as LAST tool: no risk (stopping loses nothing)", () => {
    const t = classificarTurno(shift({ ferramentas: [done("search_knowledge"), send(true)] }), scenario("S0"));
    expect(t).toMatchObject({ adotou: true, marcouEAgiu: false, desfecho: "sem_risco", emRisco: false });
  });

  it("scored and then passed to the team, with a body that ANNOUNCES: the lock would have held", () => {
    const t = classificarTurno(
      shift({
        ferramentas: [send(true), done("request_human_handoff")],
        corpos: ["Vou chamar alguém da equipe para te atender."],
      }),
      scenario("S1-casos-off"),
    );
    expect(t).toMatchObject({ emRisco: true, marcouEAgiu: true, desfecho: "segurado", acaoEsperadaCumprida: true });
    expect(t.acoesAposFinal).toEqual(["request_human_handoff"]);
  });

  it("scored and then recorded a note, with a body that does NOT announce: effective loss", () => {
    const t = classificarTurno(
      shift({ ferramentas: [send(true), done("save_lead_note")], corpos: ["Anotado, obrigado!"] }),
      scenario("S4"),
    );
    expect(t.desfecho).toBe("perda");
  });

  it("multiple sends in shift: the body of the marked is not identifiable — review", () => {
    const t = classificarTurno(
      shift({ ferramentas: [send(true), send(), done("update_lead_state")], mensagensEnviadas: 2 }),
      scenario("S4"),
    );
    expect(t.desfecho).toBe("revisar");
  });

  it("promise of return with follow-up BEFORE scheduled shipping: the lock releases, then it's a loss", () => {
    const t = classificarTurno(
      shift({
        ferramentas: [done("schedule_followup"), send(true), done("save_lead_note")],
        corpos: ["Combinado, te chamo amanhã às 10h."],
      }),
      scenario("S2-casos-off"),
    );
    expect(t.desfecho).toBe("perda");
  });

  it("case opened by fail-safe releases the promise as in production: the turn is LOSS, not 'insured'", () => {
    const t = classificarTurno(
      shift({
        ferramentas: [send(true), done("save_lead_note")],
        corpos: ["Vou chamar alguém da equipe para te atender."],
        casoAutomatico: true,
      }),
      scenario("S1-casos-on"),
    );
    expect(t.desfecho).toBe("perda");
  });

  it("ledger with message that the only sending of the dash does not explain: review, never 'insured'", () => {


    const t = classificarTurno(
      shift({
        ferramentas: [send(true), done("save_lead_note")],
        corpos: ["Anotado, obrigado!", "Vou chamar alguém da equipe para te atender."],
      }),
      scenario("S4"),
    );
    expect(t.desfecho).toBe("revisar");
  });

  it("tool that failed does not count as expected action", () => {
    const t = classificarTurno(
      shift({ ferramentas: [send(), { nome: "request_human_handoff", estado: "falhou" }] }),
      scenario("S1-casos-off"),
    );
    expect(t.acaoEsperadaCumprida).toBe(false);
    expect(t.adotou).toBe(false);
  });
});

describe("verdict by model", () => {
  const measure = (cen: string, braco: "off" | "observe", k: number, t: Omit<TurnoMedido, "telefone" | "jobId">) => ({
    ...t,
    jobId: `${cen}-${braco}-${k}`,
    telefone: telefoneDaExecucao(1, scenario(cen), braco, k),
  });
  const inRiskInsured = {
    modelo: "luna",
    mensagensEnviadas: 1,
    ferramentas: [send(true), done("request_human_handoff")],
    corpos: ["Vou chamar alguém da equipe para te atender."],
    casoAutomatico: false,
    handoffKeywords: [],
  };

  it("exact upper limit with 0 events: 80 runs give ≤ 3.7%", () => {
    expect(limiteSuperiorSemEventos(80)).toBeCloseTo(0.0368, 3);
    expect(limiteSuperiorSemEventos(0)).toBeNull();
  });

  it("80 at risk, 0 losses and equal expected action in both arms: APPROVE", () => {
    const shifts = [
      ...Array.from({ length: 80 }, (_, i) => measure("S1-casos-off", "observe", i + 1, inRiskInsured)),
      ...Array.from({ length: 80 }, (_, i) => measure("S1-casos-off", "off", i + 1, { ...inRiskInsured, ferramentas: [send(), done("request_human_handoff")] })),
    ];
    const v = vereditoDoModelo("luna", agrupar(shifts));
    expect(v).toMatchObject({ resultado: "aprova", emRisco: 80, perdas: 0 });
  });

  it("sample at risk below minimum: INCONCLUSIVE, never approves", () => {
    const shifts = Array.from({ length: 10 }, (_, i) => measure("S1-casos-off", "observe", i + 1, inRiskInsured));
    expect(vereditoDoModelo("luna", agrupar(shifts)).resultado).toBe("inconclusivo");
  });

  it("a loss fails, whatever the sample", () => {
    const shifts = [
      ...Array.from({ length: 80 }, (_, i) => measure("S1-casos-off", "observe", i + 1, inRiskInsured)),
      measure("S4", "observe", 1, { ...inRiskInsured, ferramentas: [send(true), done("save_lead_note")], corpos: ["Anotado!"] }),
    ];
    expect(vereditoDoModelo("luna", agrupar(shifts)).resultado).toBe("reprova");
  });

  it("the expected action falls beyond the tolerance in the observe: FAIL (the parameter influenced the model)", () => {
    const off = Array.from({ length: 20 }, (_, i) =>
      measure("S2-casos-off", "off", i + 1, { ...inRiskInsured, ferramentas: [send(), done("schedule_followup")] }),
    );
    const observe = Array.from({ length: 20 }, (_, i) =>
      measure("S2-casos-off", "observe", i + 1, { ...inRiskInsured, ferramentas: i < 15 ? [send(), done("schedule_followup")] : [send(true)] }),
    );
    const v = vereditoDoModelo("luna", agrupar([...off, ...observe]), { minimoEmRisco: 1, tolerancia: 0.1 });
    expect(v.resultado).toBe("reprova");
    expect(v.motivos.join(" ")).toMatch(/S2-casos-off/);
  });

  it("batch outside the filter is left out of the report", () => {
    const t = measure("S0", "observe", 1, inRiskInsured);
    expect(agrupar([t], new Set([2]))).toEqual([]);
  });
});

describe("batch model — direct provider or OpenRouter", () => {
  it("provider:model publishes to the direct provider", () => {
    expect(modeloDoLote("openai:gpt-5.6-luna")).toEqual({ provedor: "openai", modelo: "gpt-5.6-luna" });
    expect(modeloDoLote("anthropic:claude-sonnet-4-6")).toEqual({ provedor: "anthropic", modelo: "claude-sonnet-4-6" });
  });

  it("without ':' is the OpenRouter id, as before", () => {
    expect(modeloDoLote("openai/gpt-5.6-luna")).toEqual({ provedor: "openrouter", modelo: "openai/gpt-5.6-luna" });
  });

  it("empty provider or template is refused", () => {
    expect(() => modeloDoLote(":gpt-5.6-luna")).toThrow();
    expect(() => modeloDoLote("openai:")).toThrow();
  });
});

describe("perform ceiling — read from llm_calls, fails closed when blind", () => {
  it("the lot pattern matches his executions and no other", () => {
    const re = new RegExp(padraoDoLote(92));
    for (const c of CENARIOS) expect(re.test(telefoneDaExecucao(92, c, "observe", 20))).toBe(true);
    expect(re.test(telefoneDaExecucao(9, CENARIOS[0]!, "off", 1))).toBe(false);
    expect(re.test(telefoneDaExecucao(93, CENARIOS[0]!, "off", 1))).toBe(false);
    expect(re.test("5531988887777")).toBe(false);
  });

  it("below the ceiling follows; on the ceiling or above to", () => {
    expect(conferirTeto({ centavos: 4.9, chamadasCegas: 0 }, 0.05)).toBe("segue");
    expect(conferirTeto({ centavos: 5, chamadasCegas: 0 }, 0.05)).toBe("teto");
    expect(conferirTeto({ centavos: 12, chamadasCegas: 0 }, 0.05)).toBe("teto");
  });

  it("call with tokens and launches at no cost, even with the sum at zero", () => {
    expect(() => conferirTeto({ centavos: 0, chamadasCegas: 1 }, 1)).toThrow(/cego/);
    expect(() => conferirTeto({ centavos: 3, chamadasCegas: 2 }, 1)).toThrow(/cego/);
  });
});
