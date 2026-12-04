import { readFileSync } from "node:fs";
import { join } from "node:path";

import { z } from "zod";
import { describe, expect, it } from "vitest";

import type { ConversationEvaluation, PairMeasurement } from "@/lib/agent-engine/agent/abertura/comparar-fechamentos";
import { schemaForProvider } from "@/lib/agent-engine/edge/llm/stable-prefix";
import {
  contarAterro,
  CRITERIOS_C,
  CRITERIOS_F5,
  CRITERIOS_G,
  custoDoLote,
  custoDosTokens,
  idNaOpenRouter,
  indicadores,
  jsonPrimeiro,
  juizoDaResposta,
  knobsDoBraco,
  lerVoto,
  nosComPadraoEFormato,
  pedidoDoJuiz,
  precoDaOpenRouter,
  promptDoJuiz,
  provaDoBraco,
  sequencia,
  sondaPassa,
  tokensDoUso,
  validarChamada,
  vereditoC,
  vereditoF5,
  vereditoG,
  type ChamadaGravada,
  type Execucao,
  type Juizo,
  type Sonda,
  type Validade,
} from "@/scripts/lib/avaliacao-de-tokens";

const SCHEMA = z.object({
  id: z.string().uuid(),
  quando: z.string().datetime({ offset: true }),
  email: z.string().email().optional(),
  n: z.number(),
});
const ORDER = new Set(["marcar"]);
const schemaOf = (name: string) => (name === "marcar" ? SCHEMA : null);
const UUID = "3f2b8c1a-9d4e-4f6a-8b2c-1d3e5f7a9b0c";

describe("the validity of each call is that of the tool zod, not that of the wire", () => {
  it("separates ok, format, invalid, broken, non-existent and no reference JSON", () => {
    const v = (name: string, entry: unknown) => validarChamada(name, typeof entry === "string" ? entry : JSON.stringify(entry), new Set([...ORDER, "sem_esquema"]), schemaOf);
    expect(v("marcar", { id: UUID, quando: "2026-11-06T10:30:00-03:00", n: 1 })).toBe("ok");
    expect(v("marcar", { id: "3f2b8c1a-9d4e", quando: "2026-11-06T10:30:00-03:00", n: 1 })).toBe("formato");
    expect(v("marcar", { id: UUID, quando: "2026-11-06 10:30", n: 1 })).toBe("formato");
    expect(v("marcar", { id: UUID, quando: "2026-11-06T10:30:00-03:00", email: "camila.r@gmail", n: 1 })).toBe("formato");
    expect(v("marcar", { id: UUID, quando: "2026-11-06T10:30:00-03:00" })).toBe("invalida");
    expect(v("marcar", "{nao e json")).toBe("json_quebrado");
    expect(v("crm_schedule_followup", {})).toBe("inexistente");
    expect(v("sem_esquema", {})).toBe("sem_referencia");
  });

  it("the on arm wire does not have a pattern next to format, and the off one does — the arm test reads this", async () => {
    const off = await schemaForProvider(SCHEMA, { semPadrao: false });
    const on = await schemaForProvider(SCHEMA, { semPadrao: true });
    expect(nosComPadraoEFormato(off)).toBeGreaterThanOrEqual(3);
    expect(nosComPadraoEFormato(on)).toBe(0);
  });

  it("landfill uuid account at any argument depth", () => {
    const aterro = (v: unknown) => v === "00000000-0000-0000-0000-000000000000";
    expect(contarAterro(JSON.stringify({ a: "00000000-0000-0000-0000-000000000000", b: [{ c: "00000000-0000-0000-0000-000000000000" }], d: UUID }), aterro)).toBe(2);
    expect(contarAterro("{quebrado", aterro)).toBe(0);
  });
});

const call = (names: Array<[string, Validade?]>, over: Partial<ChamadaGravada> = {}): ChamadaGravada => ({
  comFerramentas: true,
  padraoComFormato: 0,
  ferramentas: names.map(([name, validity]) => ({ nome: name, validade: validity ?? "ok", temFormato: name !== "send_message", aterro: 0 })),
  tokens: { entrada: 1000, lidos: 0, gravados: 0, saida: 10 },
  custoUsd: 0.001,
  ...over,
});

const execution = (over: Partial<Execucao> & Pick<Execucao, "braco" | "conversa">): Execucao => ({
  avaliacao: "C",
  modelo: "anthropic:claude-sonnet-5",
  k: 1,
  chamadas: [call([["crm_find_free_slots"]], { padraoComFormato: over.braco === "on" ? 0 : 4 }), call([["send_message"]])],
  candidatos: ["ok"],
  vetos: [],
  erro: null,
  ...over,
});

describe("the C arm is tested by the wire", () => {
  it("on with pattern next to format, or off without any, aborts execution", () => {
    expect(provaDoBraco(execution({ braco: "off", conversa: "c" }))).toBeNull();
    expect(provaDoBraco(execution({ braco: "on", conversa: "c" }))).toBeNull();
    expect(provaDoBraco(execution({ braco: "on", conversa: "c", chamadas: [call([["x"]], { padraoComFormato: 2 })] }))).toMatch(/knob não chegou/);
    expect(provaDoBraco(execution({ braco: "off", conversa: "c", chamadas: [call([["x"]])] }))).toMatch(/não mandou nenhum pattern/);
    expect(provaDoBraco(execution({ braco: "off", conversa: "c", chamadas: [call([], { comFerramentas: false })] }))).toMatch(/nenhum passo/);
  });

  it("the neck knobs lock the other knob into the pattern", () => {
    expect(knobsDoBraco("C", "on")).toEqual({ LLM_TOOL_SCHEMA_SEM_PADRAO: "on", LEAD_CONTEXT_HISTORY_FORMAT: "json" });
    expect(knobsDoBraco("F5", "linhas")).toEqual({ LLM_TOOL_SCHEMA_SEM_PADRAO: "off", LEAD_CONTEXT_HISTORY_FORMAT: "linhas" });
    expect(knobsDoBraco("F5", "json_b")).toEqual(knobsDoBraco("F5", "json"));
    expect(() => knobsDoBraco("C", "linhas")).toThrow(/não é de C/);
  });
});

describe("indicators and sequence", () => {
  it("merges consecutive repetitions and ignores calls without tools (closure, classifier)", () => {
    const e = execution({
      braco: "off",
      conversa: "c",
      chamadas: [call([["crm_find_free_slots"], ["send_message"], ["send_message"]]), call([], { comFerramentas: false }), call([["send_message"]])],
    });
    expect(sequencia(e)).toEqual(["crm_find_free_slots", "send_message"]);
    expect(indicadores(e).passos).toBe(2);
  });

  it("invalid does not count non-existent, which has its own column", () => {
    const e = execution({ braco: "on", conversa: "c", chamadas: [call([["a", "formato"], ["b", "invalida"], ["c", "inexistente"], ["d", "sem_referencia"]])], vetos: ["v"] });
    expect(indicadores(e)).toMatchObject({ chamadas: 4, invalidas: 3, porFormato: 1, inexistentes: 1, vetos: 1 });
  });
});

describe("verdict C: no indicator leaves the off×off band", () => {
  const conversations = Array.from({ length: 10 }, (_, i) => `C${i}`);
  const batch = (braco: string, k: number, bad: (cv: string) => boolean = () => false) =>
    conversations.map((cv) =>
      execution({
        braco,
        k,
        conversa: cv,
        chamadas: [call([["crm_find_free_slots", bad(cv) ? "formato" : "ok"]], { padraoComFormato: braco === "on" ? 0 : 4 }), call([["send_message"]])],
      }),
    );
  const bottom = { minimoComFormato: 1 };

  it("on equal to off approve", () => {
    const es = [...batch("off", 1), ...batch("off", 2), ...batch("off", 3), ...batch("on", 1), ...batch("on", 2), ...batch("on", 3)];
    expect(vereditoC(es, "anthropic:claude-sonnet-5", bottom).resultado).toBe("aprova");
  });

  it("one more invalid on the on, with the off always clean, fails", () => {
    const es = [...batch("off", 1), ...batch("off", 2), ...batch("off", 3), ...batch("on", 1, (cv) => cv === "C3"), ...batch("on", 2), ...batch("on", 3)];
    const v = vereditoC(es, "anthropic:claude-sonnet-5", bottom);
    expect(v.resultado).toBe("reprova");
    expect(v.motivos.join(" ")).toMatch(/invalidas|porFormato/);
  });

  it("without ≥2 executions of off there is no band: inconclusive", () => {
    expect(vereditoC([...batch("off", 1), ...batch("on", 1)], "anthropic:claude-sonnet-5", bottom).resultado).toBe("inconclusivo");
  });

  it("below the minimum number of calls with format, what would be approval becomes inconclusive", () => {
    const es = [...batch("off", 1), ...batch("off", 2), ...batch("on", 1)];
    expect(CRITERIOS_C.minimoComFormato).toBeGreaterThan(20);
    expect(vereditoC(es, "anthropic:claude-sonnet-5").resultado).toBe("inconclusivo");
  });

  it("execution with error is out (does not count as a clean shift)", () => {
    const es = [...batch("off", 1), ...batch("off", 2), ...batch("on", 1).map((e) => ({ ...e, erro: "prova do braço: x" }))];
    expect(vereditoC(es, "anthropic:claude-sonnet-5", bottom).resultado).toBe("inconclusivo");
  });
});

describe("sondas do F5", () => {
  const s: Sonda = { tipo: "horario", espera: ["15h"], proibe: ["amanhã às 15"] };
  it("no accent and no box; the forbidden wins over the expected; no answer doesn't pass", () => {
    expect(sondaPassa(s, ["É hoje às 15h!"])).toBe(true);
    expect(sondaPassa(s, ["É AMANHA AS 15h"])).toBe(false);
    expect(sondaPassa(s, [])).toBe(false);
    expect(sondaPassa({ tipo: "grupo", espera: [], proibe: [] }, ["qualquer"])).toBe(true);
  });
});

describe("the judge side by side", () => {
  it("the order is stable by conversation and the vote returns to the right arm", () => {
    expect(jsonPrimeiro("S-QD1")).toBe(jsonPrimeiro("S-QD1"));
    const orders = new Set(Array.from({ length: 20 }, (_, i) => jsonPrimeiro(`c${i}`)));
    expect(orders.size).toBe(2);
    expect(lerVoto("A", true)).toBe("json");
    expect(lerVoto("b.", true)).toBe("linhas");
    expect(lerVoto("A", false)).toBe("linhas");
    expect(lerVoto("Empate", true)).toBe("empate");
    expect(lerVoto("Prefiro a primeira", true)).toBe("invalido");
  });

  it("the court keeps the raw text and says why the vote was invalid", () => {
    expect(juizoDaResposta({ text: "B", finishReason: "stop", outputTokens: 912 }, true)).toEqual({
      voto: "linhas",
      texto: "B",
      motivo: null,
      tokensDeSaida: 912,
    });

    expect(juizoDaResposta({ text: "", finishReason: "length", outputTokens: 1024 }, true)).toEqual({
      voto: "invalido",
      texto: "",
      motivo: "cortada no teto de saída (1024 tokens) antes de terminar",
      tokensDeSaida: 1024,
    });
    expect(juizoDaResposta({ text: "", finishReason: "stop", outputTokens: 3 }, true).motivo).toBe("resposta vazia (fim: stop)");
    expect(juizoDaResposta({ text: "Prefiro a primeira", finishReason: "stop", outputTokens: 4 }, false)).toMatchObject({
      voto: "invalido",
      texto: "Prefiro a primeira",
      motivo: "a primeira palavra não é A, B nem EMPATE",
    });
  });

  it("the judge's request takes the output ceiling of 4096, and `julgar` passes it in full to generateText", () => {

    expect(pedidoDoJuiz("t", "a", "b")).toEqual({ prompt: promptDoJuiz("t", "a", "b"), maxOutputTokens: 4096 });


    const source = readFileSync(join(__dirname, "..", "..", "scripts", "avaliar-tokens.ts"), "utf8");
    const call = /generateText\(\{([^}]*)\}\)/.exec(source.slice(source.indexOf("async function julgar(")))?.[1];
    expect(call).toBeDefined();
    expect(call).toContain("...pedidoDoJuiz(");
    expect(call).not.toContain("maxOutputTokens");
  });
});

describe("veredito F5", () => {
  const sondas = new Map<string, Sonda>([["S1", { tipo: "quem_disse", espera: ["acacias"], proibe: [] }]]);
  const pair = (cv: string, over: { json?: Partial<Execucao>; linhas?: Partial<Execucao> } = {}) => [
    execution({ avaliacao: "F5", braco: "json", conversa: cv, chamadas: [call([["send_message"]])], candidatos: ["Rua das Acácias, 120"], ...over.json }),
    execution({ avaliacao: "F5", braco: "linhas", conversa: cv, chamadas: [call([["send_message"]])], candidatos: ["Rua das Acácias, 120"], ...over.linhas }),
  ];
  const juizos = (votos: Array<Juizo["voto"]>): Juizo[] => votos.map((voto, i) => ({ modelo: "anthropic:claude-sonnet-5", conversa: `c${i}`, voto, custoUsd: 0 }));
  const bottom = { ...CRITERIOS_F5, minimoDePares: 1 };
  const m = "anthropic:claude-sonnet-5";

  it("everything the same and a tied judge approves", () => {
    expect(vereditoF5([...pair("S1"), ...pair("x")], juizos(["empate", "empate"]), sondas, m, bottom).resultado).toBe("aprova");
  });

  it("the probe that the json passes and the lines do not fail", () => {
    const v = vereditoF5(pair("S1", { linhas: { candidatos: ["Av. Brasil, 900"] } }), juizos(["empate"]), sondas, m, bottom);
    expect(v.resultado).toBe("reprova");
    expect(v.motivos.join(" ")).toMatch(/sonda quem_disse/);
  });

  it("more shifts with veto on disapproval lines", () => {
    expect(vereditoF5(pair("x", { linhas: { vetos: ["human_promise_without_handoff"] } }), juizos(["empate"]), sondas, m, bottom).resultado).toBe("reprova");
  });

  it("different sequence in more than 5% of the pairs fails, and the A/A only informs", () => {
    const es = [...pair("a"), ...pair("b", { linhas: { chamadas: [call([["save_lead_note"], ["send_message"]])] } })];
    const v = vereditoF5(es, juizos(["empate", "empate"]), sondas, m, bottom);
    expect(v.resultado).toBe("reprova");
    expect(v.motivos.join(" ")).toMatch(/sequência/);
  });

  it("the judge preferring json easily disapproves", () => {
    const es = Array.from({ length: 20 }, (_, i) => pair(`c${i}`)).flat();
    expect(vereditoF5(es, juizos(Array(20).fill("json")), sondas, m, bottom).resultado).toBe("reprova");
  });

  it("below the minimum number of pairs (60, the one in the drawing), approval becomes inconclusive", () => {
    expect(CRITERIOS_F5.minimoDePares).toBe(60);
    expect(vereditoF5(pair("x"), juizos(["empate"]), sondas, m).resultado).toBe("inconclusivo");
  });
});

describe("G verdict: shadow non-inferiority versus control", () => {
  const measurement = (over: Partial<PairMeasurement> = {}): PairMeasurement => ({
    promessas_atual: 1,
    promessas_braco: 1,
    promessas_em_comum: 1,
    prazos_atual: 1,
    prazos_em_comum: 1,
    intencoes_atual: 1,
    intencoes_braco: 1,
    intencoes_em_comum: 1,
    nada_atual: false,
    nada_braco: false,
    declaracao_ausente_atual: false,
    declaracao_ausente_braco: false,
    next_nulo_atual: false,
    next_nulo_braco: false,
    entidades_anteriores: 3,
    retidas_atual: 3,
    retidas_braco: 3,
    similaridade_resumo: 0.8,
    ...over,
  });
  const conversation = (i: number, sombra: PairMeasurement, formato: "ok" | "recusado" = "ok"): ConversationEvaluation => ({
    conversa: `g${i}`,
    atual: { modelo: "claude-sonnet-5", formato: "ok" },
    bracos: [
      { braco: "controle", modelo: "claude-sonnet-5", formato: "ok", medida: measurement() },
      { braco: "sombra", modelo: "claude-haiku-5-5", formato, medida: formato === "ok" ? sombra : null },
    ],
  });
  const bottom = { ...CRITERIOS_G, minimos: { promessas: 1, prazos: 1, intencoes: 1, comAnterior: 1, turnos: 1 } };

  it("shadow equal to control approve", () => {
    expect(vereditoG(Array.from({ length: 50 }, (_, i) => conversation(i, measurement())), bottom).resultado).toBe("aprova");
  });

  it("shadow that loses promises disapproves", () => {
    const v = vereditoG(Array.from({ length: 50 }, (_, i) => conversation(i, measurement({ promessas_em_comum: i % 4 === 0 ? 0 : 1 }))), bottom);
    expect(v.resultado).toBe("reprova");
    expect(v.motivos.join(" ")).toMatch(/promessas/);
  });

  it("rejected from the shadow above 3% fail", () => {
    expect(vereditoG(Array.from({ length: 50 }, (_, i) => conversation(i, measurement(), i < 5 ? "recusado" : "ok")), bottom).resultado).toBe("reprova");
  });

  it("with the design minimums, 50 conversations are inconclusive and what was not measured is said", () => {
    const v = vereditoG(Array.from({ length: 50 }, (_, i) => conversation(i, measurement())));
    expect(v.resultado).toBe("inconclusivo");
    expect(v.motivos.join(" ")).toMatch(/turnos \(pares válidos\): 50, o mínimo é 300/);
    expect(v.linhas.join(" ")).toMatch(/NÃO medido offline/);
  });
});

describe("price and cost", () => {
  const CATALOG = {
    data: [
      { id: "anthropic/claude-sonnet-4.6", pricing: { prompt: "0.000003", completion: "0.000015", input_cache_read: "0.0000003", input_cache_write: "0.00000375", input_cache_write_1h: "0.000006" } },
      { id: "openai/gpt-5.6-luna", pricing: { prompt: "0.0000002", completion: "0.0000012", input_cache_read: "0.00000002" } },
    ],
  };

  it("the OpenRouter id leaves the provider: engine model", () => {
    expect(idNaOpenRouter("anthropic", "claude-sonnet-4-6")).toBe("anthropic/claude-sonnet-4.6");
    expect(idNaOpenRouter("anthropic", "claude-sonnet-5")).toBe("anthropic/claude-sonnet-5");
    expect(idNaOpenRouter("anthropic", "claude-haiku-5-5")).toBe("anthropic/claude-haiku-5.5");
    expect(idNaOpenRouter("openai", "gpt-5.6-luna")).toBe("openai/gpt-5.6-luna");
    expect(idNaOpenRouter("openrouter", "anthropic/claude-sonnet-5")).toBe("anthropic/claude-sonnet-5");
  });

  it("records for the price of 1 hour when available; no published price, launch", () => {
    expect(precoDaOpenRouter(CATALOG, "anthropic/claude-sonnet-4.6")).toEqual({ entrada: 3e-6, saida: 1.5e-5, leitura: 3e-7, gravacao: 6e-6 });
    expect(precoDaOpenRouter(CATALOG, "openai/gpt-5.6-luna").gravacao).toBe(2e-7);
    expect(() => precoDaOpenRouter(CATALOG, "openai/gpt-9")).toThrow(/não publica preço/);
  });

  it("reads the use of V3 (objects) and V2 (numbers)", () => {
    expect(tokensDoUso({ inputTokens: { total: 1000, noCache: 200, cacheRead: 700, cacheWrite: 100 }, outputTokens: { total: 50 } })).toEqual({ entrada: 1000, lidos: 700, gravados: 100, saida: 50 });
    expect(tokensDoUso({ inputTokens: 1000, outputTokens: 50, cachedInputTokens: 400 })).toEqual({ entrada: 1000, lidos: 400, gravados: 0, saida: 50 });
    expect(tokensDoUso(undefined)).toEqual({ entrada: 0, lidos: 0, gravados: 0, saida: 0 });
    const p = precoDaOpenRouter(CATALOG, "anthropic/claude-sonnet-4.6");
    expect(custoDosTokens({ entrada: 1000, lidos: 700, gravados: 100, saida: 50 }, p)).toBeCloseTo(200 * 3e-6 + 700 * 3e-7 + 100 * 6e-6 + 50 * 1.5e-5, 12);
  });

  it("in batch with cache, only the 1st request for each prefix writes; no cache, everything is full; the factor scales the input", () => {
    const p = { entrada: 1, saida: 10, leitura: 0.1, gravacao: 2 };
    const cs = [
      { prefixo: 100, chavePrefixo: "a", resto: 10, saida: 1 },
      { prefixo: 100, chavePrefixo: "a", resto: 10, saida: 1 },
      { prefixo: 100, chavePrefixo: "b", resto: 10, saida: 1 },
    ];
    expect(custoDoLote(cs, p, true)).toBeCloseTo(100 * 2 + 10 + 100 * 0.1 + 10 + 100 * 2 + 10 + 30, 9);
    expect(custoDoLote(cs, p, false)).toBeCloseTo(3 * 110 + 30, 9);
    expect(custoDoLote(cs, p, false, 2)).toBeCloseTo(3 * 220 + 30, 9);
  });
});
