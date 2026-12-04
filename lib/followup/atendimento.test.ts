import { describe, expect, it, vi } from "vitest";
import type pg from "pg";

import type { FlowEdge, FlowGraph, FlowNode } from "./graph-schema";
import {
  escolherFluxoDoTurno,
  escolherFluxoPelaEtapa,
  escolherFluxoPeloGatilho,
  finalizarFluxoDeAtendimento,
  iniciarFluxoDeAtendimento,
  podeComecarParaOContato,
  mapearChecklist,
  melhorFluxoPorGatilho,
  montarResumoDoRoteiro,
  processarInboundDoFluxo,
  encerrarRoteirosVencidos,
  renderBlocoDeAtendimento,
  situacaoDoChecklist,
  valoresDoChecklist,
  type ChecklistDeAtendimento,
  type EstadoDeAtendimento,
} from "./atendimento";

function inValue(node: Partial<FlowNode> & Pick<FlowNode, "id" | "type" | "config">): FlowNode {
  return { label: node.id, position: { x: 0, y: 0 }, ...node } as FlowNode;
}

function edge(source: string, target: string): FlowEdge {
  return { id: `${source}-${target}`, source, target, priority: 0, condition: { type: "always" } };
}

function graphLocal(nodes: FlowNode[], edges: FlowEdge[]): FlowGraph {
  return { nodes, edges } as FlowGraph;
}

const collect = (id: string, key: string, required = true) =>
  inValue({ id, type: "collect", config: { key, label: key, type: "text", required, permite_correcao: true } });
const skill = (id: string, name: string) => inValue({ id, type: "skill", config: { skill_name: name } });
const trigger = (id: string) => inValue({ id, type: "trigger", config: {} });
const end = (id: string) => inValue({ id, type: "end", config: { outcome: "converted" } });

describe("mapearChecklist", () => {
  it("reads trigger → question → skill → end", () => {
    const r = mapearChecklist(
      graphLocal(
        [trigger("t"), collect("c1", "cidade"), skill("s1", "catalogo-apresentacao"), end("e")],
        [edge("t", "c1"), edge("c1", "s1"), edge("s1", "e")],
      ),
    );
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.checklist.passos.map((p) => p.kind)).toEqual(["collect", "skill"]);
      expect(r.checklist.fim.id).toBe("e");
    }
  });

  it("rejects multiple-output branching", () => {
    const r = mapearChecklist(
      graphLocal(
        [trigger("t"), collect("c1", "cidade"), collect("c2", "cnh"), end("e")],
        [edge("t", "c1"), edge("t", "c2"), edge("c1", "e"), edge("c2", "e")],
      ),
    );
    expect(r.ok).toBe(false);
  });

  it("rejects non-service nodes", () => {
    const wait = inValue({ id: "w", type: "wait", config: { mode: "fixed", duration_ms: 300_000 } });
    const r = mapearChecklist(graphLocal([trigger("t"), wait, end("e")], [edge("t", "w"), edge("w", "e")]));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.erro).toContain("wait");
  });

  it("rejects cycles", () => {
    const r = mapearChecklist(
      graphLocal([trigger("t"), collect("c1", "cidade"), end("e")], [edge("t", "c1"), edge("c1", "t")]),
    );
    expect(r.ok).toBe(false);
  });

  it("rejects missing unique triggers", () => {
    const r = mapearChecklist(graphLocal([collect("c1", "cidade"), end("e")], [edge("c1", "e")]));
    expect(r.ok).toBe(false);
  });

  it("rejects paths not reaching End", () => {
    const r = mapearChecklist(graphLocal([trigger("t"), collect("c1", "cidade")], [edge("t", "c1")]));
    expect(r.ok).toBe(false);
  });
});

describe("melhorFluxoPorGatilho — engine entry", () => {
  const flows = [
    { id: "q", nome: "Qualificação", gatilhos: ["quero uma moto", "interesse", "comprar"] },
    { id: "f", nome: "Financiamento", gatilhos: ["financiar", "parcela", "cpf"] },
    { id: "t", nome: "Troca", gatilhos: ["troca", "dar minha moto na troca"] },
  ];

  it("chooses highest matched-trigger count", () => {
    expect(melhorFluxoPorGatilho(flows, "quero financiar, qual a parcela?")?.id).toBe("f");
  });

  it("ignores accents and case", () => {
    expect(melhorFluxoPorGatilho(flows, "QUERO DAR MINHA MOTO NA TROCA")?.id).toBe("t");
  });

  it("no match returns null", () => {
    expect(melhorFluxoPorGatilho(flows, "bom dia, tudo bem?")).toBeNull();
  });

  it("more triggers in one message win", () => {
    expect(melhorFluxoPorGatilho(flows, "tenho interesse, quero comprar")?.id).toBe("q");
  });
});

describe("situacaoDoChecklist", () => {
  const checklist: ChecklistDeAtendimento = {
    passos: [
      { kind: "collect", node: collect("c1", "cidade") as Extract<FlowNode, { type: "collect" }> },
      { kind: "skill", node: skill("s1", "catalogo-apresentacao") as Extract<FlowNode, { type: "skill" }> },
      { kind: "collect", node: collect("c2", "cnh") as Extract<FlowNode, { type: "collect" }> },
      { kind: "collect", node: collect("c3", "obs", false) as Extract<FlowNode, { type: "collect" }> },
    ],
    fim: end("e") as Extract<FlowNode, { type: "end" }>,
  };

  it("no values means all pending and incomplete", () => {
    const s = situacaoDoChecklist(checklist, new Set());
    expect(s.pendentes.map((n) => n.config.key)).toEqual(["cidade", "cnh", "obs"]);
    expect(s.obrigatoriosPendentes.map((n) => n.config.key)).toEqual(["cidade", "cnh"]);
    expect(s.skills).toEqual(["catalogo-apresentacao"]);
    expect(s.completo).toBe(false);
  });

  it("required fields filled: OPTIONAL remains pending through End", () => {
    const s = situacaoDoChecklist(checklist, new Set(["cidade", "cnh"]));
    expect(s.pendentes.map((n) => n.config.key)).toEqual(["obs"]);
    expect(s.completo).toBe(false);
  });

  it("all filled means no pending fields", () => {
    const s = situacaoDoChecklist(checklist, new Set(["cidade", "cnh", "obs"]));
    expect(s.pendentes).toHaveLength(0);
    expect(s.completo).toBe(true);
  });

  it("unanswered questions reaching cap become exhausted and nonblocking", () => {
    const s = situacaoDoChecklist(checklist, new Set(), {
      tentativas: { cidade: 3, cnh: 3 },
      maxTentativas: 3,
    });


    expect(s.pendentes.map((n) => n.config.key)).toEqual(["obs"]);
    expect(s.esgotadas.map((n) => n.config.key)).toEqual(["cidade", "cnh"]);
    expect(s.completo).toBe(false);
  });

  it("all filled OR exhausted means complete, including optional exhaustion", () => {
    const s = situacaoDoChecklist(checklist, new Set(["cidade", "cnh"]), {
      tentativas: { obs: 3 },
      maxTentativas: 3,
    });
    expect(s.pendentes).toHaveLength(0);
    expect(s.completo).toBe(true);
  });

  it("below-cap questions remain pending", () => {
    const s = situacaoDoChecklist(checklist, new Set(), {
      tentativas: { cidade: 2 },
      maxTentativas: 3,
    });
    expect(s.pendentes.map((n) => n.config.key)).toEqual(["cidade", "cnh", "obs"]);
    expect(s.esgotadas).toHaveLength(0);
    expect(s.completo).toBe(false);
  });
});

const ORG = "org-A";

function list(nodes: FlowNode[], edges: FlowEdge[]): ChecklistDeAtendimento {
  const r = mapearChecklist(graphLocal(nodes, edges));
  if (!r.ok) throw new Error(r.erro);
  return r.checklist;
}

function stateWith(
  checklist: ChecklistDeAtendimento,
  valuesLocal: Record<string, string> = {},
  attempts: Record<string, number> = {},

  questionsAsked: ReadonlySet<string> = new Set(
    checklist.passos.flatMap((p) => (p.kind === "collect" ? [p.node.config.key] : [])),
  ),
): EstadoDeAtendimento {
  return {
    enrollment: {
      id: "enr-A",
      pointer_id: "ptr-A",
      version_id: "ver-A",
      contact_id: "ct",
      current_node_id: "t",
      status: "coletando",
    },
    nomeDoFluxo: "Sign-up",
    checklist,
    valores: valuesLocal,
    tentativas: attempts,
    perguntasFeitas: questionsAsked,
    maxTentativas: 3,
    situacao: situacaoDoChecklist(checklist, new Set(Object.keys(valuesLocal)), { tentativas: attempts, maxTentativas: 3 }),
  };
}

function poolFake(opts: { proximoGrafo?: FlowGraph; contatoAnonimizado?: boolean } = {}) {
  const sqls: string[] = [];
  const params: unknown[][] = [];
  const keysLocal = new Set<string>();
  const query = async (sql: string, values: unknown[] = []) => {
    sqls.push(sql);
    params.push(values);
    if (/insert into followup_enrollment_events/.test(sql)) {
      const keyLocal = values[5] as string | null;
      if (keyLocal !== null) {
        if (keysLocal.has(keyLocal)) return { rows: [], rowCount: 0 };
        keysLocal.add(keyLocal);
      }
      return { rows: [], rowCount: 1 };
    }
    if (/update contacts/.test(sql)) return { rows: [], rowCount: opts.contatoAnonimizado ? 0 : 1 };
    if (/update followup_enrollments/.test(sql)) return { rows: [], rowCount: 1 };
    if (/select p\.active_version_id, v\.graph/.test(sql) && opts.proximoGrafo) {
      return { rows: [{ active_version_id: "ver-B", graph: opts.proximoGrafo }], rowCount: 1 };
    }
    if (/insert into followup_enrollments/.test(sql)) return { rows: [{ id: "enr-B" }], rowCount: 1 };
    return { rows: [], rowCount: 0 };
  };
  const events = () =>
    sqls
      .map((s, i) => ({ s, p: params[i]! }))
      .filter(({ s }) => /insert into followup_enrollment_events/.test(s))
      .map(({ p }) => ({ tipo: p[3] as string, payload: JSON.parse(p[4] as string) as Record<string, unknown> }));
  return { pool: { query } as unknown as pg.Pool, sqls, params, eventos: events };
}

const cityAndDriverLicense = () =>
  list(
    [trigger("t"), collect("c1", "cidade"), collect("c2", "cnh"), end("e")],
    [edge("t", "c1"), edge("c1", "c2"), edge("c2", "e")],
  );

describe("valoresDoChecklist — answers live in custom_fields", () => {
  it("reads only script keys as text", () => {
    expect(
      valoresDoChecklist(cityAndDriverLicense(), { cidade: "Campinas", cnh: true, link_site: "x", vazio: "" }),
    ).toEqual({ cidade: "Campinas", cnh: "true" });
  });

  it("existing contact fields prevent repeated questions", () => {
    const c = cityAndDriverLicense();
    const valuesLocal2 = valoresDoChecklist(c, { cidade: "Campinas" });
    const s = situacaoDoChecklist(c, new Set(Object.keys(valuesLocal2)));
    expect(s.pendentes.map((n) => n.config.key)).toEqual(["cnh"]);
  });

  it("invalid custom_fields, including null/arrays, never crash", () => {
    expect(valoresDoChecklist(cityAndDriverLicense(), null)).toEqual({});
    expect(valoresDoChecklist(cityAndDriverLicense(), [1, 2])).toEqual({});
  });
});

describe("processarInboundDoFluxo — writing and trail", () => {
  it("validator answers update organization-filtered contact custom_fields", async () => {
    const { pool, sqls, params } = poolFake();
    await processarInboundDoFluxo(pool, {
      organizationId: ORG,
      estado: stateWith(cityAndDriverLicense()),
      texto: "moro em Campinas",
      messageId: "m1",
      validacoes: [{ campo: "cidade", valor: "Campinas" }],
    });
    const i = sqls.findIndex((s) => /update contacts/.test(s));
    expect(i).toBeGreaterThanOrEqual(0);
    expect(sqls[i]).toMatch(/custom_fields = coalesce\(custom_fields, '\{\}'::jsonb\) \|\|/);
    expect(sqls[i]).toMatch(/where organization_id = \$1 and id = \$2/);
    expect(params[i]).toEqual([ORG, "ct", "cidade", "Campinas"]);
  });

  it("TRAIL never includes answer values", async () => {
    const { pool, eventos: eventsLocal } = poolFake();
    await processarInboundDoFluxo(pool, {
      organizationId: ORG,
      estado: stateWith(cityAndDriverLicense()),
      texto: "Campinas, e tenho CNH sim",
      messageId: "m1",
      validacoes: [
        { campo: "cidade", valor: "Campinas" },
        { campo: "cnh", valor: "true" },
      ],
    });
    const trail = JSON.stringify(eventsLocal());
    expect(eventsLocal().map((e) => e.tipo)).toEqual([
      "roteiro_mensagem",
      "roteiro_resposta",
      "roteiro_resposta",
      "roteiro_concluido",
    ]);
    expect(trail).not.toContain("Campinas");
    expect(trail).not.toContain("valor");
  });

  it("replayed messages neither write nor count again", async () => {
    const { pool, sqls } = poolFake();
    const args = {
      organizationId: ORG,
      estado: stateWith(cityAndDriverLicense()),
      texto: "ok",
      messageId: "m-repetida",
    };
    await processarInboundDoFluxo(pool, args);
    const afterOfFirst = sqls.length;
    const r = await processarInboundDoFluxo(pool, args);
    expect(r.concluiu).toBe(false);

    expect(sqls.length - afterOfFirst).toBe(1);
  });

  it("acknowledgments count FIRST pending attempts; detours do not", async () => {
    const wave = poolFake();
    await processarInboundDoFluxo(wave.pool, {
      organizationId: ORG,
      estado: stateWith(cityAndDriverLicense()),
      texto: "ok",
      messageId: "m1",
    });
    expect(wave.eventos().map((e) => e.tipo)).toEqual(["roteiro_mensagem", "roteiro_tentativa"]);
    expect(wave.eventos()[1]!.payload).toEqual({ campo: "cidade" });

    const detour = poolFake();
    await processarInboundDoFluxo(detour.pool, {
      organizationId: ORG,
      estado: stateWith(cityAndDriverLicense()),
      texto: "vocês abrem no sábado?",
      messageId: "m2",
    });
    expect(detour.eventos().map((e) => e.tipo)).toEqual(["roteiro_mensagem", "roteiro_fora_do_fluxo"]);
  });

  it("anonymized contacts receive no writes or answered markers", async () => {
    const { pool, eventos: eventsLocal2 } = poolFake({ contatoAnonimizado: true });
    const r = await processarInboundDoFluxo(pool, {
      organizationId: ORG,
      estado: stateWith(cityAndDriverLicense()),
      texto: "Campinas",
      messageId: "m1",
      validacoes: [{ campo: "cidade", valor: "Campinas" }],
    });
    expect(r.concluiu).toBe(false);
    expect(eventsLocal2().map((e) => e.tipo)).toEqual(["roteiro_mensagem"]);
  });

  it("final attempt exhausts question and closes as exhausted", async () => {
    const c = list([trigger("t"), collect("c1", "cidade"), end("e")], [edge("t", "c1"), edge("c1", "e")]);
    const { pool, sqls, params } = poolFake();
    const r = await processarInboundDoFluxo(pool, {
      organizationId: ORG,
      estado: stateWith(c, {}, { cidade: 2 }),
      texto: "ok",
      messageId: "m1",
    });
    expect(r.concluiu).toBe(true);
    const i = sqls.findIndex((s) => /update followup_enrollments/.test(s));
    expect(sqls[i]).toMatch(/status = 'completed'/);
    expect(sqls[i]).toMatch(/and status = 'coletando'/);
    expect(params[i]![2]).toBe("exhausted");
  });

  it("LATE REPLY (#1130, @vgamkt): exhausted questions accept validator values", async () => {

    const { pool, sqls, params, eventos: eventsLocal3 } = poolFake();
    const state = stateWith(cityAndDriverLicense(), {}, { cidade: 3 });
    expect(state.situacao.esgotadas.map((n) => n.config.key)).toEqual(["cidade"]);

    await processarInboundDoFluxo(pool, {
      organizationId: ORG,
      estado: state,
      texto: "ah, eu moro em Campinas",
      messageId: "m1",
      validacoes: [{ campo: "cidade", valor: "Campinas" }],
    });

    const i = sqls.findIndex((s) => /update contacts/.test(s));
    expect(i, "o valor tardio precisa ser gravado no contato").toBeGreaterThanOrEqual(0);
    expect(params[i]).toEqual([ORG, "ct", "cidade", "Campinas"]);
    expect(eventsLocal3().map((e) => e.tipo)).toContain("roteiro_resposta");
  });

  it("control: fields outside script remain discarded", async () => {
    const { pool, sqls } = poolFake();
    await processarInboundDoFluxo(pool, {
      organizationId: ORG,
      estado: stateWith(cityAndDriverLicense(), {}, { cidade: 3 }),
      texto: "meu cpf é 529.982.247-25",
      messageId: "m1",
      validacoes: [{ campo: "cpf", valor: "52998224725" }],
    });
    expect(sqls.some((s) => /update contacts/.test(s))).toBe(false);
  });

  it("all answered closes as converted, not exhausted", async () => {
    const c = list([trigger("t"), collect("c1", "cidade"), end("e")], [edge("t", "c1"), edge("c1", "e")]);
    const { pool, sqls, params } = poolFake();
    await processarInboundDoFluxo(pool, {
      organizationId: ORG,
      estado: stateWith(c),
      texto: "Campinas",
      messageId: "m1",
      validacoes: [{ campo: "cidade", valor: "Campinas" }],
    });
    const i = sqls.findIndex((s) => /update followup_enrollments/.test(s));
    expect(params[i]![2]).toBe("converted");
  });
});

describe("finalizarFluxoDeAtendimento — chaining", () => {
  const endWith = (to: unknown) =>
    inValue({
      id: "e",
      type: "end",
      config: { outcome: "converted", ao_finalizar: to } as Extract<FlowNode, { type: "end" }>["config"],
    });
  const stateEnd = (toLocal: unknown) =>
    stateWith(
      list([trigger("t"), collect("c1", "cidade"), endWith(toLocal)], [edge("t", "c1"), edge("c1", "e")]),
      { cidade: "Campinas" },
    );
  const graphB = graphLocal([trigger("tB"), collect("cB", "outro"), end("eB")], [edge("tB", "cB"), edge("cB", "eB")]);

  it("chains next script in coletando without clock, recording encadeou", async () => {
    const { pool, sqls, eventos: eventsLocal4 } = poolFake({ proximoGrafo: graphB });
    const r = await finalizarFluxoDeAtendimento(pool, {
      organizationId: ORG,
      estado: stateEnd({ tipo: "proximo_fluxo", fluxo: "ptr-B" }),
    });
    expect(r.proximoEnrollmentId).toBe("enr-B");
    const ins = sqls.find((s) => /insert into followup_enrollments/.test(s))!;
    expect(ins).toMatch(/'coletando', null/);
    expect(eventsLocal4().map((e) => e.tipo)).toEqual(["roteiro_concluido", "roteiro_iniciado", "roteiro_encadeou"]);
  });

  it("NEVER self-chains into infinite loops", async () => {
    const { pool, sqls } = poolFake({ proximoGrafo: graphB });
    const r = await finalizarFluxoDeAtendimento(pool, {
      organizationId: ORG,
      estado: stateEnd({ tipo: "proximo_fluxo", fluxo: "ptr-A" }),
    });
    expect(r.proximoEnrollmentId).toBeNull();
    expect(sqls.some((s) => /insert into followup_enrollments/.test(s))).toBe(false);
  });
});

describe("montarResumoDoRoteiro — deterministic handoff/UI summary without model", () => {
  it("label/value pairs follow question order and mark missing fields", () => {
    const summary = montarResumoDoRoteiro({ nomeDoFluxo: "Sign-up", checklist: cityAndDriverLicense(), valores: { cidade: "Campinas" } });
    expect(summary).toBe('Roteiro "Sign-up" — cidade: Campinas; cnh: (not answered)');
  });

  it("turn block includes prior summary without nonexistent-tool instructions", () => {
    const e = { ...stateWith(cityAndDriverLicense()), notaAnterior: 'Roteiro "Cadastro" — cidade: Campinas' };
    const block = renderBlocoDeAtendimento(e);
    expect(block).toContain('Context from the previous conversation: Roteiro "Cadastro" — cidade: Campinas');
    expect(block).not.toContain("flow_collect");
    expect(renderBlocoDeAtendimento(stateWith(cityAndDriverLicense()))).not.toContain("Contexto do atendimento anterior");
  });
});

describe("encerrarRoteirosVencidos — deadline, 0397", () => {
  it("calls database function with batch and returns closed count", async () => {
    const rpc = vi.fn(async () => ({ data: 3, error: null }));
    expect(await encerrarRoteirosVencidos({ rpc }, 50)).toBe(3);
    expect(rpc).toHaveBeenCalledWith("fn_encerrar_roteiros_vencidos", { p_limite: 50 });
  });

  it("database errors propagate for caller logging", async () => {
    const rpc = vi.fn(async () => ({ data: null, error: { message: "permission denied" } }));
    await expect(encerrarRoteirosVencidos({ rpc })).rejects.toThrow("permission denied");
  });
});

describe("unasked questions — adversarial PR review 2", () => {
  const cnh = () =>
    list(
      [trigger("t"), inValue({ id: "c1", type: "collect", config: { key: "tem_cnh", label: "Tem CNH", type: "boolean", required: true, permite_correcao: true } }), end("e")],
      [edge("t", "c1"), edge("c1", "e")],
    );

  it('yes without prior question is neither answer nor attempt', async () => {
    const { pool, sqls, eventos: eventsLocal5 } = poolFake();
    const r = await processarInboundDoFluxo(pool, {
      organizationId: ORG,
      estado: stateWith(cnh(), {}, {}, new Set()),
      texto: "sim",
      messageId: "m1",
    });
    expect(r.concluiu).toBe(false);
    expect(sqls.some((q) => /update contacts/.test(q))).toBe(false);
    expect(eventsLocal5().map((e) => e.tipo)).toEqual(["roteiro_mensagem"]);
  });

  it('identical yes answers an asked question', async () => {
    const { pool, sqls } = poolFake();
    await processarInboundDoFluxo(pool, { organizationId: ORG, estado: stateWith(cnh()), texto: "sim", messageId: "m1" });
    expect(sqls.some((q) => /update contacts/.test(q))).toBe(true);
  });
});


describe("completed scripts restart only when permitted", () => {
  const graphWith = (settings?: Record<string, unknown>) =>
    ({
      ...graphLocal(
        [trigger("t"), collect("c1", "cidade"), end("e")],
        [edge("t", "c1"), edge("c1", "e")],
      ),
      ...(settings ? { settings: { max_tentativas_pergunta: 3, ...settings } } : {}),
    }) as FlowGraph;

  it("default prevents restarts; pode_recomecar allows; never-completed always starts", () => {
    expect(podeComecarParaOContato(undefined, false)).toBe(true);
    expect(podeComecarParaOContato(undefined, true)).toBe(false);
    expect(podeComecarParaOContato({ max_tentativas_pergunta: 3 }, true)).toBe(false);
    expect(podeComecarParaOContato({ max_tentativas_pergunta: 3, pode_recomecar: true }, true)).toBe(true);
  });

  function databaseOfTrigger(rowsLocal: Array<{ id: string; nome: string; graph: FlowGraph; ja_concluiu: boolean }>) {
    const calls: Array<{ sql: string; params: unknown[] }> = [];
    const pool = {
      query: async (sql: string, params: unknown[] = []) => {
        calls.push({ sql, params });
        return { rows: rowsLocal, rowCount: rowsLocal.length };
      },
    } as unknown as pg.Pool;
    return { pool, chamadas: calls };
  }

  it("completed scripts leave trigger selection for another script", async () => {
    const { pool, chamadas: callsLocal } = databaseOfTrigger([
      { id: "cadastro", nome: "Sign-up", graph: { ...graphWith(), settings: { max_tentativas_pergunta: 3, gatilhos: ["quero"] } } as FlowGraph, ja_concluiu: true },
      { id: "agenda", nome: "Calendar", graph: { ...graphWith(), settings: { max_tentativas_pergunta: 3, gatilhos: ["quero"] } } as FlowGraph, ja_concluiu: false },
    ]);
    const r = await escolherFluxoPeloGatilho(pool, { organizationId: ORG, contactId: "ct-1", texto: "quero" });
    expect(r?.id).toBe("agenda");

    expect(callsLocal[0]!.params).toEqual([ORG, "ct-1"]);
    expect(callsLocal[0]!.sql).toMatch(/e\.contact_id = \$2/);
    expect(callsLocal[0]!.sql).toMatch(/e\.status = 'completed'/);

    expect(callsLocal[0]!.sql).toMatch(/e\.pointer_id = p\.id/);
  });

  it("pode_recomecar lets completed scripts win trigger selection again", async () => {
    const { pool } = databaseOfTrigger([
      { id: "agenda", nome: "Calendar", graph: { ...graphWith(), settings: { max_tentativas_pergunta: 3, gatilhos: ["agendar"], pode_recomecar: true } } as FlowGraph, ja_concluiu: true },
    ]);
    const r = await escolherFluxoPeloGatilho(pool, { organizationId: ORG, contactId: "ct-1", texto: "quero agendar" });
    expect(r?.id).toBe("agenda");
  });


  const STAGE_X = "11111111-1111-4111-8111-111111111111";
  const STAGE_Y = "22222222-2222-4222-8222-222222222222";

  const INPUT = "2026-10-01T10:00:00.000Z";
  const BEFORE_FROM_INPUT = "2026-09-01T10:00:00.000Z";
  const AFTER_FROM_INPUT = "2026-10-02T10:00:00.000Z";

  function databaseFromStage(
    stage: string | null,
    rowsLocal2: Array<{ id: string; nome: string; graph: FlowGraph; ja_concluiu: boolean }>,
    opts: {

      stageChangedAt?: string | Date | null;

      createdAt?: string | Date | null;

      status?: string;

      enrollments?: Array<{ pointer_id: string; started_at: string | Date }>;
    } = {},
  ) {
    const stageChangedAt = opts.stageChangedAt === undefined ? INPUT : opts.stageChangedAt;
    const createdAt = opts.createdAt === undefined ? INPUT : opts.createdAt;
    const status = opts.status ?? "open";
    const enrollments = opts.enrollments ?? [];
    const callsLocal2: Array<{ sql: string; params: unknown[] }> = [];
    const pool = {
      query: async (sql: string, params: unknown[] = []) => {
        callsLocal2.push({ sql, params });
        if (/from crm_leads/.test(sql)) {


          const onlyOpen = /status = 'open'/.test(sql);
          if (stage === null || (onlyOpen && status !== "open")) return { rows: [], rowCount: 0 };
          return {
            rows: [{ stage_id: stage, stage_changed_at: stageChangedAt, created_at: createdAt }],
            rowCount: 1,
          };
        }
        if (/from followup_flow_pointers p/.test(sql)) {
          const requestsBirth = /max\(e\.started_at\)/.test(sql);
          const rowsFromInput = rowsLocal2.map((l) => {
            const ofScript = enrollments
              .filter((e) => e.pointer_id === l.id)
              .map((e) => e.started_at)
              .sort((a, b) => new Date(a).getTime() - new Date(b).getTime());
            return {
              ...l,
              ultimo_nascimento: requestsBirth ? (ofScript.at(-1) ?? null) : null,
            };
          });
          return { rows: rowsFromInput, rowCount: rowsFromInput.length };
        }
        return { rows: rowsLocal2, rowCount: rowsLocal2.length };
      },
    } as unknown as pg.Pool;
    return { pool, chamadas: callsLocal2 };
  }

  const byStage = (...stages: string[]) =>
    ({ max_tentativas_pergunta: 3, etapas_do_funil: stages }) as FlowGraph["settings"];

  it("stage matching starts script using contact CARD stage", async () => {
    const { pool, chamadas: callsLocal3 } = databaseFromStage(STAGE_X, [
      { id: "proposta", nome: "Proposal", graph: { ...graphWith(), settings: byStage(STAGE_X) } as FlowGraph, ja_concluiu: false },
    ]);
    const r = await escolherFluxoPelaEtapa(pool, { organizationId: ORG, contactId: "ct-1" });
    expect(r).toEqual({ id: "proposta", nome: "Proposal" });

    expect(callsLocal3[0]!.params).toEqual([ORG, "ct-1"]);
    expect(callsLocal3[0]!.sql).toMatch(/from crm_leads/);
    expect(callsLocal3[0]!.sql).toMatch(/order by updated_at desc/);

    expect(callsLocal3[1]!.sql).toMatch(/p\.surface = 'atendimento'/);
  });

  it("OTHER stages do not start this script", async () => {
    const { pool } = databaseFromStage(STAGE_Y, [
      { id: "proposta", nome: "Proposal", graph: { ...graphWith(), settings: byStage(STAGE_X) } as FlowGraph, ja_concluiu: false },
    ]);
    expect(await escolherFluxoPelaEtapa(pool, { organizationId: ORG, contactId: "ct-1" })).toBeNull();
  });

  it("no card starts nothing and avoids script queries", async () => {
    const { pool, chamadas: callsLocal4 } = databaseFromStage(null, [
      { id: "proposta", nome: "Proposal", graph: { ...graphWith(), settings: byStage(STAGE_X) } as FlowGraph, ja_concluiu: false },
    ]);
    expect(await escolherFluxoPelaEtapa(pool, { organizationId: ORG, contactId: "ct-1" })).toBeNull();
    expect(callsLocal4).toHaveLength(1);
  });

  it("completed stage scripts compete again only with pode_recomecar", async () => {
    const completed = { id: "antigo", nome: "Antigo", graph: { ...graphWith(), settings: byStage(STAGE_X) } as FlowGraph, ja_concluiu: true };

    const withoutRestart = databaseFromStage(STAGE_X, [completed]);
    expect(await escolherFluxoPelaEtapa(withoutRestart.pool, { organizationId: ORG, contactId: "ct-1" })).toBeNull();

    const withRestart = databaseFromStage(STAGE_X, [
      { ...completed, graph: { ...graphWith(), settings: { ...byStage(STAGE_X), pode_recomecar: true } } as FlowGraph },
    ]);
    expect((await escolherFluxoPelaEtapa(withRestart.pool, { organizationId: ORG, contactId: "ct-1" }))?.id).toBe("antigo");
  });

  it("same-stage ties resolve by name, not database order", async () => {
    const { pool } = databaseFromStage(STAGE_X, [
      { id: "z", nome: "Zebra", graph: { ...graphWith(), settings: byStage(STAGE_X) } as FlowGraph, ja_concluiu: false },
      { id: "a", nome: "Alfa", graph: { ...graphWith(), settings: byStage(STAGE_X) } as FlowGraph, ja_concluiu: false },
    ]);
    expect((await escolherFluxoPelaEtapa(pool, { organizationId: ORG, contactId: "ct-1" }))?.id).toBe("a");
  });

  it("⭐ consumed ENTRY: enrollment newer than stage entry excludes script", async () => {
    const { pool, chamadas: callsLocal5 } = databaseFromStage(
      STAGE_X,
      [{ id: "proposta", nome: "Proposal", graph: { ...graphWith(), settings: byStage(STAGE_X) } as FlowGraph, ja_concluiu: false }],
      { enrollments: [{ pointer_id: "proposta", started_at: AFTER_FROM_INPUT }] },
    );
    expect(await escolherFluxoPelaEtapa(pool, { organizationId: ORG, contactId: "ct-1" })).toBeNull();
    expect(callsLocal5[0]!.sql).toMatch(/stage_changed_at/);
    expect(callsLocal5[0]!.sql).toMatch(/created_at/);
    expect(callsLocal5[1]!.sql).toMatch(/max\(e\.started_at\)/);
    expect(callsLocal5[1]!.sql).toMatch(/e\.pointer_id = p\.id/);
    expect(callsLocal5[1]!.params).toEqual([ORG, "ct-1"]);
  });

  it("NEW entry: older enrollment does not consume reentry", async () => {
    const { pool } = databaseFromStage(
      STAGE_X,
      [{ id: "proposta", nome: "Proposal", graph: { ...graphWith(), settings: byStage(STAGE_X) } as FlowGraph, ja_concluiu: false }],
      { enrollments: [{ pointer_id: "proposta", started_at: BEFORE_FROM_INPUT }] },
    );
    expect((await escolherFluxoPelaEtapa(pool, { organizationId: ORG, contactId: "ct-1" }))?.id).toBe("proposta");
  });

  it("⭐ pode_recomecar cannot rearm a stationary card every turn", async () => {
    const { pool } = databaseFromStage(
      STAGE_X,
      [
        {
          id: "agenda",
          nome: "Calendar",
          graph: { ...graphWith(), settings: { ...byStage(STAGE_X), pode_recomecar: true } } as FlowGraph,
          ja_concluiu: true,
        },
      ],
      { enrollments: [{ pointer_id: "agenda", started_at: AFTER_FROM_INPUT }] },
    );
    expect(await escolherFluxoPelaEtapa(pool, { organizationId: ORG, contactId: "ct-1" })).toBeNull();
  });

  it("⭐ directly created cards without stage_changed_at use created_at", async () => {
    const script = {
      id: "proposta",
      nome: "Proposal",
      graph: { ...graphWith(), settings: byStage(STAGE_X) } as FlowGraph,
      ja_concluiu: false,
    };

    const after = databaseFromStage(STAGE_X, [script], {
      stageChangedAt: null,
      createdAt: INPUT,
      enrollments: [{ pointer_id: "proposta", started_at: AFTER_FROM_INPUT }],
    });
    expect(await escolherFluxoPelaEtapa(after.pool, { organizationId: ORG, contactId: "ct-1" })).toBeNull();

    const before = databaseFromStage(STAGE_X, [script], {
      stageChangedAt: null,
      createdAt: INPUT,
      enrollments: [{ pointer_id: "proposta", started_at: BEFORE_FROM_INPUT }],
    });
    expect((await escolherFluxoPelaEtapa(before.pool, { organizationId: ORG, contactId: "ct-1" }))?.id).toBe("proposta");
  });

  it("migration 0071 timestamp overrides created_at with LATEST movement", async () => {


    const { pool } = databaseFromStage(
      STAGE_X,
      [{ id: "proposta", nome: "Proposal", graph: { ...graphWith(), settings: byStage(STAGE_X) } as FlowGraph, ja_concluiu: false }],
      {
        stageChangedAt: INPUT,
        createdAt: BEFORE_FROM_INPUT,
        enrollments: [{ pointer_id: "proposta", started_at: "2026-09-15T10:00:00.000Z" }],
      },
    );
    expect((await escolherFluxoPelaEtapa(pool, { organizationId: ORG, contactId: "ct-1" }))?.id).toBe("proposta");
  });

  it("⭐ pg timestamptz Date: enrollment 500 ms later in SAME second consumes entry", async () => {
    const { pool } = databaseFromStage(
      STAGE_X,
      [
        {
          id: "agenda",
          nome: "Calendar",
          graph: { ...graphWith(), settings: { ...byStage(STAGE_X), pode_recomecar: true } } as FlowGraph,
          ja_concluiu: true,
        },
      ],
      {
        stageChangedAt: new Date("2026-10-22T12:00:00.300Z"),
        enrollments: [{ pointer_id: "agenda", started_at: new Date("2026-10-22T12:00:00.800Z") }],
      },
    );
    expect(await escolherFluxoDoTurno(pool, { organizationId: ORG, contactId: "ct-1", texto: "oi, tudo bem?" })).toBeNull();
  });

  it("declared behavior: cards already at stage activate next message after enabling", async () => {
    const { pool } = databaseFromStage(
      STAGE_X,
      [{ id: "proposta", nome: "Proposal", graph: { ...graphWith(), settings: byStage(STAGE_X) } as FlowGraph, ja_concluiu: false }],
      { stageChangedAt: new Date("2026-01-01T00:00:00Z") },
    );
    expect(await escolherFluxoDoTurno(pool, { organizationId: ORG, contactId: "ct-1", texto: "oi" })).toEqual({
      id: "proposta",
      nome: "Proposal",
      origem: "etapa",
    });
  });

  it("unreadable stage-entry dates activate nothing and query no scripts", async () => {
    const { pool, chamadas: callsLocal6 } = databaseFromStage(
      STAGE_X,
      [{ id: "proposta", nome: "Proposal", graph: { ...graphWith(), settings: byStage(STAGE_X) } as FlowGraph, ja_concluiu: false }],
      { stageChangedAt: null, createdAt: null },
    );
    expect(await escolherFluxoPelaEtapa(pool, { organizationId: ORG, contactId: "ct-1" })).toBeNull();
    expect(callsLocal6).toHaveLength(1);
  });

  it("⭐ stationary WON cards never activate or query scripts", async () => {
    const { pool, chamadas: callsLocal7 } = databaseFromStage(
      STAGE_X,
      [{ id: "proposta", nome: "Proposal", graph: { ...graphWith(), settings: byStage(STAGE_X) } as FlowGraph, ja_concluiu: false }],
      { status: "won" },
    );
    expect(await escolherFluxoPelaEtapa(pool, { organizationId: ORG, contactId: "ct-1" })).toBeNull();
    expect(await escolherFluxoDoTurno(pool, { organizationId: ORG, contactId: "ct-1", texto: "oi, tudo bem?" })).toBeNull();


    expect(callsLocal7[0]!.sql).toMatch(/status = 'open'/);
  });

  it("⭐ stationary LOST cards never activate scripts", async () => {
    const { pool } = databaseFromStage(
      STAGE_X,
      [{ id: "proposta", nome: "Proposal", graph: { ...graphWith(), settings: byStage(STAGE_X) } as FlowGraph, ja_concluiu: false }],
      { status: "lost" },
    );
    expect(await escolherFluxoPelaEtapa(pool, { organizationId: ORG, contactId: "ct-1" })).toBeNull();
  });

  it("OPEN cards at the same stage still activate", async () => {
    const { pool } = databaseFromStage(
      STAGE_X,
      [{ id: "proposta", nome: "Proposal", graph: { ...graphWith(), settings: byStage(STAGE_X) } as FlowGraph, ja_concluiu: false }],
      { status: "open" },
    );
    expect((await escolherFluxoPelaEtapa(pool, { organizationId: ORG, contactId: "ct-1" }))?.id).toBe("proposta");
  });

  it("⭐ unmatched trigger reads active scripts ONCE for stage reuse", async () => {
    const { pool, chamadas: callsLocal8 } = databaseFromStage(STAGE_X, [
      { id: "proposta", nome: "Proposal", graph: { ...graphWith(), settings: byStage(STAGE_X) } as FlowGraph, ja_concluiu: false },
    ]);
    const r = await escolherFluxoDoTurno(pool, { organizationId: ORG, contactId: "ct-1", texto: "oi, tudo bem?" });

    expect(r).toEqual({ id: "proposta", nome: "Proposal", origem: "etapa" });
    expect(callsLocal8.filter((c) => /from followup_flow_pointers p/.test(c.sql))).toHaveLength(1);

    expect(callsLocal8[0]!.sql).toMatch(/from followup_flow_pointers p/);
    expect(callsLocal8[1]!.sql).toMatch(/from crm_leads/);
  });

  it("matching explicit triggers avoid card reads", async () => {
    const { pool, chamadas: callsLocal9 } = databaseFromStage(STAGE_X, [
      {
        id: "cadastro",
        nome: "Sign-up",
        graph: { ...graphWith(), settings: { max_tentativas_pergunta: 3, gatilhos: ["quero"], etapas_do_funil: [STAGE_X] } } as FlowGraph,
        ja_concluiu: false,
      },
    ]);
    const r = await escolherFluxoDoTurno(pool, { organizationId: ORG, contactId: "ct-1", texto: "quero" });
    expect(r).toEqual({ id: "cadastro", nome: "Sign-up", origem: "gatilho" });
    expect(callsLocal9.some((c) => /from crm_leads/.test(c.sql))).toBe(false);
  });

  it("no open card avoids unnecessary script reads", async () => {
    const { pool, chamadas: callsLocal10 } = databaseFromStage(null, [
      { id: "proposta", nome: "Proposal", graph: { ...graphWith(), settings: byStage(STAGE_X) } as FlowGraph, ja_concluiu: false },
    ]);
    const r = await escolherFluxoDoTurno(pool, { organizationId: ORG, contactId: "ct-1", texto: "oi, tudo bem?" });
    expect(r).toBeNull();

    expect(callsLocal10.filter((c) => /from followup_flow_pointers p/.test(c.sql))).toHaveLength(1);
  });

  function databaseOfStart(row: { graph: FlowGraph; ja_concluiu: boolean }) {
    const sqls: string[] = [];
    const params: unknown[][] = [];
    const pool = {
      query: async (sql: string, p: unknown[] = []) => {
        sqls.push(sql);
        params.push(p);
        if (/select p\.active_version_id, v\.graph/.test(sql)) {
          return { rows: [{ active_version_id: "ver-1", ...row }], rowCount: 1 };
        }
        if (/insert into followup_enrollments/.test(sql)) return { rows: [{ id: "enr-1" }], rowCount: 1 };
        return { rows: [], rowCount: 1 };
      },
    } as unknown as pg.Pool;
    return { pool, sqls, params };
  }

  for (const origin of ["gatilho", "roteador", "encadeamento"] as const) {
    it(`início por ${origin}: contato que já concluiu NÃO recomeça no padrão`, async () => {
      const { pool, sqls, params } = databaseOfStart({ graph: graphWith(), ja_concluiu: true });
      const r = await iniciarFluxoDeAtendimento(pool, {
        organizationId: ORG,
        contactId: "ct-1",
        flowPointerId: "ptr-1",
        origem: origin,
      });
      expect(r).toBeNull();
      expect(sqls.some((s) => /insert into followup_enrollments/.test(s))).toBe(false);
      expect(params[0]).toEqual([ORG, "ptr-1", "ct-1"]);
      expect(sqls[0]).toMatch(/e\.pointer_id = p\.id/);
    });
  }

  it("start: pode_recomecar permits restart", async () => {
    const { pool } = databaseOfStart({ graph: graphWith({ pode_recomecar: true }), ja_concluiu: true });
    const r = await iniciarFluxoDeAtendimento(pool, {
      organizationId: ORG,
      contactId: "ct-1",
      flowPointerId: "ptr-1",
      origem: "gatilho",
    });
    expect(r).toBe("enr-1");
  });

  it("start: never-completed scripts start by default", async () => {
    const { pool } = databaseOfStart({ graph: graphWith(), ja_concluiu: false });
    const r = await iniciarFluxoDeAtendimento(pool, {
      organizationId: ORG,
      contactId: "ct-1",
      flowPointerId: "ptr-1",
      origem: "gatilho",
    });
    expect(r).toBe("enr-1");
  });

  it("A→B chaining starts B after A completes without restart permission", async () => {
    const enrollments = [{ id: "enr-A", pointer_id: "ptr-A", contact_id: "ct", status: "coletando" }];
    const graphBLocal = graphLocal([trigger("tB"), collect("cB", "outro"), end("eB")], [edge("tB", "cB"), edge("cB", "eB")]);
    const sqls: string[] = [];
    const query = async (sql: string, v: unknown[] = []) => {
      sqls.push(sql);
      if (/update followup_enrollments/.test(sql)) {
        for (const e of enrollments) if (e.id === v[1] && e.status === "coletando") e.status = "completed";
        return { rows: [], rowCount: 1 };
      }
      if (/select p\.active_version_id, v\.graph/.test(sql)) {
        const [, pointer, contact] = v;
        const already_completed = enrollments.some(
          (e) =>
            (!/e\.pointer_id = p\.id/.test(sql) || e.pointer_id === pointer) &&
            (!/e\.contact_id = \$3/.test(sql) || e.contact_id === contact) &&
            (!/e\.status = 'completed'/.test(sql) || e.status === "completed"),
        );
        return { rows: [{ active_version_id: "ver-B", graph: graphBLocal, ja_concluiu: already_completed }], rowCount: 1 };
      }
      if (/insert into followup_enrollments/.test(sql)) return { rows: [{ id: "enr-B" }], rowCount: 1 };
      return { rows: [], rowCount: 1 };
    };
    const endForB = inValue({
      id: "e",
      type: "end",
      config: {
        outcome: "converted",
        ao_finalizar: { tipo: "proximo_fluxo", fluxo: "ptr-B" },
      } as Extract<FlowNode, { type: "end" }>["config"],
    });
    const r = await finalizarFluxoDeAtendimento({ query } as unknown as pg.Pool, {
      organizationId: ORG,
      estado: stateWith(list([trigger("t"), collect("c1", "cidade"), endForB], [edge("t", "c1"), edge("c1", "e")]), {
        cidade: "Campinas",
      }),
    });
    expect(enrollments[0]!.status).toBe("completed");
    expect(r.proximoEnrollmentId).toBe("enr-B");
    expect(sqls.some((s) => /insert into followup_enrollments/.test(s))).toBe(true);
  });
});
