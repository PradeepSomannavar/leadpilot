import { describe, expect, it } from "vitest";
import type pg from "pg";

import { validaCamposExigidos } from "@/lib/leads/campos-exigidos";

import {
  carregarEstadoDeAtendimento,
  mapearChecklist,
  processarInboundDoFluxo,
  situacaoDoChecklist,
  valoresDoChecklist,
  type ChecklistDeAtendimento,
  type EstadoDeAtendimento,
} from "./atendimento";
import { collectConfigSchema, type FlowEdge, type FlowGraph, type FlowNode } from "./graph-schema";
import type { VinculoDoNegocio } from "./negocio-do-roteiro";

const ORG = "org-A";
const CONTACT = "ct";
const STAGE = "11111111-2222-4333-8444-555555555555";



function inValue(node: Partial<FlowNode> & Pick<FlowNode, "id" | "type" | "config">): FlowNode {
  return { label: node.id, position: { x: 0, y: 0 }, ...node } as FlowNode;
}

function edge(source: string, target: string): FlowEdge {
  return { id: `${source}-${target}`, source, target, priority: 0, condition: { type: "always" } };
}

const trigger = () => inValue({ id: "t", type: "trigger", config: {} });
const end = () => inValue({ id: "e", type: "end", config: { outcome: "converted" } });

type QuestionConfig = Extract<FlowNode, { type: "collect" }>["config"];

function question(key: string, config: Partial<QuestionConfig> = {}): FlowNode {
  const cfg: QuestionConfig = {
    key,
    label: key,
    type: "text",
    required: true,
    permite_correcao: true,
    ...config,
  };
  return inValue({ id: `c-${key}`, type: "collect", config: cfg });
}

function checklist(g: FlowGraph): ChecklistDeAtendimento {
  const r = mapearChecklist(g);
  if (!r.ok) throw new Error(r.erro);
  return r.checklist;
}


function graphOf(key: string, destination?: "contato" | "negocio"): FlowGraph {
  return {
    nodes: [trigger(), question(key, destination ? { destino: destination } : {}), end()],
    edges: [edge("t", `c-${key}`), edge(`c-${key}`, "e")],
  } as FlowGraph;
}

const scriptOf = (key: string, destinationLocal?: "contato" | "negocio") =>
  checklist(graphOf(key, destinationLocal));

function stateWith(
  chk: ChecklistDeAtendimento,
  valuesLocal: Record<string, string> = {},
  attempts: Record<string, number> = {},
  deal?: VinculoDoNegocio,
): EstadoDeAtendimento {
  return {
    enrollment: {
      id: "enr-A",
      pointer_id: "ptr-A",
      version_id: "ver-A",
      contact_id: CONTACT,
      current_node_id: "t",
      status: "coletando",
    },
    nomeDoFluxo: "Qualificação",
    checklist: chk,
    valores: valuesLocal,
    ...(deal !== undefined ? { negocio: deal } : {}),
    tentativas: attempts,
    perguntasFeitas: new Set(
      chk.passos.flatMap((p) => (p.kind === "collect" ? [p.node.config.key] : [])),
    ),
    maxTentativas: 3,
    situacao: situacaoDoChecklist(chk, new Set(Object.keys(valuesLocal)), {
      tentativas: attempts,
      maxTentativas: 3,
    }),
  };
}



function poolRecording(
  opts: { card: Record<string, unknown> | null; contatoAnonimizado?: boolean } = { card: {} },
) {
  const sqls: string[] = [];
  const params: unknown[][] = [];
  const keysLocal = new Set<string>();

  let targetLocal: string | null = null;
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
    if (/update crm_leads/.test(sql)) {
      targetLocal = values[4] as string;
      if (opts.card === null) return { rows: [], rowCount: 0 };
      opts.card[values[2] as string] = values[3];
      return { rows: [], rowCount: 1 };
    }
    if (/update followup_enrollments/.test(sql)) return { rows: [], rowCount: 1 };
    return { rows: [], rowCount: 0 };
  };
  const events = () =>
    sqls
      .map((s, i) => ({ s, p: params[i]! }))
      .filter(({ s }) => /insert into followup_enrollment_events/.test(s))
      .map(({ p }) => ({
        tipo: p[3] as string,
        payload: JSON.parse(p[4] as string) as Record<string, unknown>,
      }));
  return { pool: { query } as unknown as pg.Pool, sqls, params, eventos: events, alvoDoCard: () => targetLocal };
}



function poolRead(opts: {
  graph: unknown;
  camposDoContato: Record<string, unknown>;
  card: { id: string; custom_fields: Record<string, unknown> } | null;
}) {
  const sqls: string[] = [];
  const candidates = () =>
    opts.card === null ? [] : [{ id: opts.card.id, title: null as string | null }];
  const query = async (sql: string, values: unknown[] = []) => {
    sqls.push(sql);

    if (/event_type = 'roteiro_negocio'/.test(sql)) {
      return {
        rows: opts.card === null ? [] : [{ lead_id: opts.card.id }],
        rowCount: opts.card === null ? 0 : 1,
      };
    }

    if (/select id, title/.test(sql)) {
      const rows = candidates();
      return { rows, rowCount: rows.length };
    }
    if (/select custom_fields[\s\S]*from crm_leads/.test(sql)) {
      const targetLocal2 = opts.card !== null && values[1] === opts.card.id;
      return { rows: targetLocal2 ? [{ custom_fields: opts.card!.custom_fields }] : [], rowCount: targetLocal2 ? 1 : 0 };
    }
    if (/e\.status = 'coletando'/.test(sql)) {
      return {
        rows: [
          {
            id: "enr-A",
            pointer_id: "ptr-A",
            version_id: "ver-A",
            contact_id: CONTACT,
            current_node_id: "t",
            status: "coletando",
            nome: "Qualificação",
            graph: opts.graph,
          },
        ],
        rowCount: 1,
      };
    }
    if (/e\.status = 'completed'/.test(sql)) return { rows: [], rowCount: 0 };
    if (/select custom_fields from contacts/.test(sql)) {
      return { rows: [{ custom_fields: opts.camposDoContato }], rowCount: 1 };
    }
    if (/followup_enrollment_events/.test(sql)) return { rows: [], rowCount: 0 };
    return { rows: [], rowCount: 0 };
  };
  return { pool: { query } as unknown as pg.Pool, sqls };
}

const load = (pool: pg.Pool) =>
  carregarEstadoDeAtendimento(pool, { organizationId: ORG, contactId: CONTACT });

describe("collect-node destination schema (#3363)", () => {
  it("absent key means contato without graph injection", () => {
    const r = collectConfigSchema.safeParse({ key: "cidade", label: "City" });
    expect(r.success).toBe(true);
    if (r.success) expect("destino" in r.data).toBe(false);
  });

  it("accepts negocio and rejects unknown destinations", () => {
    expect(
      collectConfigSchema.safeParse({ key: "cidade", label: "C", destino: "negocio" }).success,
    ).toBe(true);
    expect(
      collectConfigSchema.safeParse({ key: "cidade", label: "C", destino: "loja" }).success,
    ).toBe(false);
  });
});

describe("scenario A — deal destination writes card, NOT contact", () => {

  const LINK: VinculoDoNegocio = { tipo: "fixado", leadId: "lead-1", titulo: "Viagem Chile" };

  it("validator path uses crm_leads, never update contacts", async () => {
    const card: Record<string, unknown> = {};
    const { pool, sqls, params, eventos: eventsLocal, alvoDoCard: targetOfCard } = poolRecording({ card });
    const r = await processarInboundDoFluxo(pool, {
      organizationId: ORG,
      estado: stateWith(scriptOf("destino_viagem", "negocio"), {}, {}, LINK),
      texto: "quero viajar para Cancun",
      messageId: "m1",
      validacoes: [{ campo: "destino_viagem", valor: "Cancun" }],
    });

    expect(r.concluiu).toBe(true);
    const i = sqls.findIndex((s) => /update crm_leads/.test(s));
    expect(i, "a resposta precisa ir para o card").toBeGreaterThanOrEqual(0);
    expect(sqls[i]).toMatch(/status = 'open'/);

    expect(sqls[i]).toMatch(/id = \$5/);
    expect(sqls[i]).not.toMatch(/order by updated_at/);
    expect(params[i]).toEqual([ORG, CONTACT, "destino_viagem", "Cancun", "lead-1"]);
    expect(targetOfCard()).toBe("lead-1");
    expect(sqls.some((s) => /update contacts/.test(s))).toBe(false);
    expect(card).toEqual({ destino_viagem: "Cancun" });
    expect(eventsLocal().map((e) => e.tipo)).toEqual([
      "roteiro_mensagem",
      "roteiro_resposta",
      "roteiro_concluido",
    ]);
  });

  it("deterministic DATE capture uses the same destination card", async () => {
    const card: Record<string, unknown> = {};
    const { pool, sqls } = poolRecording({ card });
    const g: FlowGraph = {
      nodes: [trigger(), question("data_ida", { type: "date", destino: "negocio" }), end()],
      edges: [edge("t", "c-data_ida"), edge("c-data_ida", "e")],
    } as FlowGraph;
    await processarInboundDoFluxo(pool, {
      organizationId: ORG,
      estado: stateWith(checklist(g), {}, {}, LINK),
      texto: "dia 12/03/2027",
      messageId: "m1",
    });

    expect(sqls.some((s) => /update crm_leads/.test(s))).toBe(true);
    expect(sqls.some((s) => /update contacts/.test(s))).toBe(false);
    expect(card).toEqual({ data_ida: "2027-03-12" });
  });

  it("no open deal means no writes anywhere, including contact", async () => {
    const { pool, sqls } = poolRecording({ card: null });
    const r = await processarInboundDoFluxo(pool, {
      organizationId: ORG,
      estado: stateWith(scriptOf("destino_viagem", "negocio"), {}, {}, { tipo: "nenhum" }),
      texto: "Cancun",
      messageId: "m1",
      validacoes: [{ campo: "destino_viagem", valor: "Cancun" }],
    });
    expect(r.concluiu).toBe(false);
    expect(sqls.some((s) => /update contacts/.test(s))).toBe(false);
    expect(sqls.some((s) => /update crm_leads/.test(s))).toBe(false);
  });

  it("required pipeline-stage fields SEE card values", async () => {
    const card: Record<string, unknown> = {};
    const { pool } = poolRecording({ card });
    await processarInboundDoFluxo(pool, {
      organizationId: ORG,
      estado: stateWith(scriptOf("destino_viagem", "negocio"), {}, {}, LINK),
      texto: "Cancun",
      messageId: "m1",
      validacoes: [{ campo: "destino_viagem", valor: "Cancun" }],
    });



    const settingsOfPipeline = {
      fields: [
        {
          key: "destino_viagem",
          label: "Destino",
          type: "text",
          obrigatorio_em: { etapas: [STAGE] },
        },
      ],
    };
    const withoutValue = validaCamposExigidos({
      lead: { custom_fields: {} },
      settingsDoFunil: settingsOfPipeline,
      destino: { stageId: STAGE },
    });
    expect(withoutValue.faltando.map((f) => f.chave)).toEqual(["destino_viagem"]);

    const withValue = validaCamposExigidos({
      lead: { custom_fields: card },
      settingsDoFunil: settingsOfPipeline,
      destino: { stageId: STAGE },
    });
    expect(withValue.faltando).toEqual([]);
  });
});

describe("scenario B — asks fields again for each deal", () => {
  const graph = graphOf("destino_viagem", "negocio");

  it("SAME deal's stored value counts as answered", async () => {
    const { pool } = poolRead({
      graph,
      camposDoContato: {},
      card: { id: "lead-1", custom_fields: { destino_viagem: "Cancun" } },
    });
    const state = await load(pool);
    expect(state).not.toBeNull();
    expect(state!.valores).toEqual({ destino_viagem: "Cancun" });
    expect(state!.situacao.pendentes).toEqual([]);
    expect(state!.situacao.completo).toBe(true);
  });

  it("SECOND deal ignores contact history and asks again", async () => {


    const { pool, sqls } = poolRead({
      graph,
      camposDoContato: { destino_viagem: "Cancun" },
      card: { id: "lead-2", custom_fields: {} },
    });
    const stateLocal = await load(pool);
    expect(stateLocal).not.toBeNull();
    expect(stateLocal!.valores).toEqual({});
    expect(stateLocal!.situacao.pendentes.map((n) => n.config.key)).toEqual(["destino_viagem"]);
    expect(stateLocal!.situacao.completo).toBe(false);

    expect(sqls.some((s) => /from crm_leads/.test(s) && /status = 'open'/.test(s))).toBe(true);
  });

  it("contact without open card keeps deal question pending", async () => {
    const { pool } = poolRead({
      graph,
      camposDoContato: { destino_viagem: "Cancun" },
      card: null,
    });
    const stateLocal2 = await load(pool);
    expect(stateLocal2).not.toBeNull();
    expect(stateLocal2!.valores).toEqual({});
    expect(stateLocal2!.situacao.pendentes.map((n) => n.config.key)).toEqual(["destino_viagem"]);
  });
});

describe("scenario C — contact destination remains byte-identical", () => {
  it("retains contacts.custom_fields SQL without touching cards", async () => {
    const { pool, sqls, params } = poolRecording({ card: {} });
    await processarInboundDoFluxo(pool, {
      organizationId: ORG,
      estado: stateWith(scriptOf("cidade")),
      texto: "Campinas",
      messageId: "m1",
      validacoes: [{ campo: "cidade", valor: "Campinas" }],
    });
    const i = sqls.findIndex((s) => /update contacts/.test(s));
    expect(i).toBeGreaterThanOrEqual(0);
    expect(sqls[i]).toMatch(/custom_fields = coalesce\(custom_fields, '\{\}'::jsonb\) \|\|/);
    expect(sqls[i]).toMatch(/where organization_id = \$1 and id = \$2/);
    expect(params[i]).toEqual([ORG, CONTACT, "cidade", "Campinas"]);
    expect(sqls.some((s) => /update crm_leads/.test(s))).toBe(false);
  });

  it("existing contact values avoid card-read cost", async () => {
    const { pool, sqls } = poolRead({
      graph: graphOf("cidade"),
      camposDoContato: { cidade: "Campinas" },
      card: { id: "lead-1", custom_fields: { cidade: "São Paulo" } },
    });
    const stateLocal3 = await load(pool);
    expect(stateLocal3).not.toBeNull();
    expect(stateLocal3!.valores).toEqual({ cidade: "Campinas" });
    expect(stateLocal3!.situacao.pendentes).toEqual([]);
    expect(sqls.some((s) => /from crm_leads/.test(s))).toBe(false);
  });

  it("mixed scripts keep each question's source separate", () => {
    const g: FlowGraph = {
      nodes: [
        trigger(),
        question("cidade"),
        question("destino_viagem", { destino: "negocio" }),
        end(),
      ],
      edges: [
        edge("t", "c-cidade"),
        edge("c-cidade", "c-destino_viagem"),
        edge("c-destino_viagem", "e"),
      ],
    } as FlowGraph;
    const chk = checklist(g);
    expect(valoresDoChecklist(chk, { cidade: "Campinas", destino_viagem: "São Paulo" })).toEqual({
      cidade: "Campinas",
    });
    expect(valoresDoChecklist(chk, { cidade: "Campinas" }, { destino_viagem: "Cancun" })).toEqual({
      cidade: "Campinas",
      destino_viagem: "Cancun",
    });
  });
});
