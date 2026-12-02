import { describe, expect, it } from "vitest";
import type pg from "pg";

import {
  carregarEstadoDeAtendimento,
  processarInboundDoFluxo,
  renderBlocoDeAtendimento,
  type EstadoDeAtendimento,
} from "./atendimento";
import type { FlowEdge, FlowGraph, FlowNode } from "./graph-schema";
import {
  fixarNegocioDoRoteiro,
  lerNegocioFixado,
  resumoDoNegocio,
  resolverVinculoDoNegocio,
  type CandidatoAoNegocio,
} from "./negocio-do-roteiro";

const ORG = "org-A";
const CONTACT = "ct";



function inValue(node: Partial<FlowNode> & Pick<FlowNode, "id" | "type" | "config">): FlowNode {
  return { label: node.id, position: { x: 0, y: 0 }, ...node } as FlowNode;
}

function edge(source: string, target: string): FlowEdge {
  return { id: `${source}-${target}`, source, target, priority: 0, condition: { type: "always" } };
}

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

function graphOf(key: string, destination: "contato" | "negocio" = "negocio"): FlowGraph {
  return {
    nodes: [inValue({ id: "t", type: "trigger", config: {} }), question(key, { destino: destination }), inValue({ id: "e", type: "end", config: { outcome: "converted" } })],
    edges: [edge("t", `c-${key}`), edge(`c-${key}`, "e")],
  } as FlowGraph;
}



interface FakeCard {
  id: string;
  titulo: string;
  custom_fields: Record<string, unknown>;
  aberto: boolean;

  criadoEm: number;

  atualizadoEm: number;
}

interface FakeEvent {
  enrollmentId: string;
  tipo: string;
  payload: Record<string, unknown>;
  chave: string | null;
}

function createDatabase(opts: {
  graph: FlowGraph;
  cartoes: FakeCard[];
  camposDoContato?: Record<string, unknown>;
  enrollmentId?: string;
}) {
  const cards = new Map(opts.cartoes.map((c) => [c.id, { ...c, custom_fields: { ...c.custom_fields } }]));
  const events: FakeEvent[] = [];
  const sqls: string[] = [];
  const params: unknown[][] = [];
  let clock = 100;
  let enrollmentCurrent = opts.enrollmentId ?? "enr-1";

  const open = () =>
    [...cards.values()].filter((c) => c.aberto).sort((a, b) => a.criadoEm - b.criadoEm || a.id.localeCompare(b.id));

  const pinnedOf = (enr: string): string | null => {
    const ev = events.find((e) => e.enrollmentId === enr && e.tipo === "roteiro_negocio");
    const lead = ev?.payload.lead_id;
    return typeof lead === "string" ? lead : null;
  };

  const applyRecording = (leadId: string, field: string, value: string): number => {
    const card = cards.get(leadId);
    if (!card || !card.aberto) return 0;
    card.custom_fields[field] = value;
    card.atualizadoEm = ++clock;
    return 1;
  };

  const query = async (sql: string, values: unknown[] = []) => {
    sqls.push(sql);
    params.push(values);

    if (/insert into followup_enrollment_events/.test(sql)) {
      const keyLocal = values[5] as string | null;
      const enrollment = values[1] as string;
      if (keyLocal !== null && events.some((e) => e.enrollmentId === enrollment && e.chave === keyLocal)) {
        return { rows: [], rowCount: 0 };
      }
      events.push({
        enrollmentId: enrollment,
        tipo: values[3] as string,
        payload: JSON.parse(values[4] as string) as Record<string, unknown>,
        chave: keyLocal,
      });
      return { rows: [], rowCount: 1 };
    }


    if (/event_type = 'roteiro_negocio'/.test(sql)) {
      const lead = pinnedOf(values[1] as string);
      return { rows: lead === null ? [] : [{ lead_id: lead }], rowCount: lead === null ? 0 : 1 };
    }


    if (/select id, title/.test(sql)) {
      return { rows: open().map((c) => ({ id: c.id, title: c.titulo })), rowCount: open().length };
    }


    if (/from crm_leads/.test(sql) && /order by updated_at desc/.test(sql)) {
      const moreRecent = [...cards.values()].filter((c) => c.aberto).sort((a, b) => b.atualizadoEm - a.atualizadoEm)[0];
      return { rows: moreRecent ? [{ id: moreRecent.id, custom_fields: moreRecent.custom_fields }] : [], rowCount: moreRecent ? 1 : 0 };
    }


    if (/select custom_fields[\s\S]*from crm_leads/.test(sql)) {
      const cardLocal = cards.get(values[1] as string);
      return { rows: cardLocal && cardLocal.aberto ? [{ custom_fields: cardLocal.custom_fields }] : [], rowCount: cardLocal && cardLocal.aberto ? 1 : 0 };
    }

    if (/e\.status = 'coletando'/.test(sql)) {
      return {
        rows: [
          {
            id: enrollmentCurrent,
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
      return { rows: [{ custom_fields: opts.camposDoContato ?? {} }], rowCount: 1 };
    }
    if (/from followup_enrollment_events/.test(sql)) return { rows: [], rowCount: 0 };

    if (/update crm_leads/.test(sql)) {
      const fieldLocal = values[2] as string;
      const valueLocal = values[3] as string;

      if (/order by updated_at desc/.test(sql)) {
        const moreRecentLocal = [...cards.values()].filter((c) => c.aberto).sort((a, b) => b.atualizadoEm - a.atualizadoEm)[0];
        if (!moreRecentLocal) return { rows: [], rowCount: 0 };
        return { rows: [], rowCount: applyRecording(moreRecentLocal.id, fieldLocal, valueLocal) };
      }
      return { rows: [], rowCount: applyRecording(values[4] as string, fieldLocal, valueLocal) };
    }
    if (/update contacts/.test(sql)) return { rows: [], rowCount: 1 };
    if (/update followup_enrollments/.test(sql)) return { rows: [], rowCount: 1 };
    return { rows: [], rowCount: 0 };
  };

  return {
    pool: { query } as unknown as pg.Pool,
    sqls,
    params,
    eventos: events,
    cartao: (id: string) => cards.get(id)!,
    abrirCartao: (cardLocal2: Omit<FakeCard, "aberto" | "custom_fields" | "criadoEm" | "atualizadoEm">) => {
      cards.set(cardLocal2.id, {
        ...cardLocal2,
        aberto: true,
        custom_fields: {},
        criadoEm: clock++,
        atualizadoEm: clock++,
      });
    },
    fecharCartao: (id: string) => {
      const c = cards.get(id);
      if (c) c.aberto = false;
    },

    usarEnrollment: (id: string) => {
      enrollmentCurrent = id;
    },

    editar: (id: string) => {
      const c = cards.get(id);
      if (c) c.atualizadoEm = ++clock;
    },
    fixadoDe: pinnedOf,
  };
}

const cardOf = (id: string, titleLocal: string, fields: Record<string, unknown> = {}): FakeCard => ({
  id,
  titulo: titleLocal,
  custom_fields: fields,
  aberto: true,
  criadoEm: 1,
  atualizadoEm: 1,
});

const load = (pool: pg.Pool) =>
  carregarEstadoDeAtendimento(pool, { organizationId: ORG, contactId: CONTACT });


const reply = (pool: pg.Pool, state: EstadoDeAtendimento, valueLocal2: string, messageId = "m1") =>
  processarInboundDoFluxo(pool, {
    organizationId: ORG,
    estado: state,
    texto: valueLocal2,
    messageId,
    validacoes: [{ campo: "destino_viagem", valor: valueLocal2 }],
  });

describe("(a) stable link: editing another card never redirects answers", () => {
  it("answers go to INITIAL card despite later edits elsewhere", async () => {
    const database = createDatabase({
      graph: graphOf("destino_viagem"),
      cartoes: [cardOf("lead-A", "Viagem Chile")],
    });


    const start = await load(database.pool);
    expect(start).not.toBeNull();
    expect(database.fixadoDe("enr-1")).toBe("lead-A");
    expect(start!.negocio).toEqual({ tipo: "fixado", leadId: "lead-A", titulo: "Viagem Chile" });



    database.abrirCartao({ id: "lead-B", titulo: "Viagem Bahia" });
    database.editar("lead-B");
    database.editar("lead-B");


    const turn = await load(database.pool);
    expect(turn!.negocio).toEqual({ tipo: "fixado", leadId: "lead-A", titulo: "Viagem Chile" });
    const r = await reply(database.pool, turn!, "Cancun");

    expect(r.concluiu).toBe(true);
    expect(database.cartao("lead-A").custom_fields).toEqual({ destino_viagem: "Cancun" });
    expect(database.cartao("lead-B").custom_fields).toEqual({});

    expect(database.eventos.filter((e) => e.tipo === "roteiro_negocio")).toHaveLength(1);
  });

  it("reads also use linked card for already-answered values", async () => {
    const databaseLocal = createDatabase({
      graph: graphOf("destino_viagem"),
      cartoes: [cardOf("lead-A", "Viagem Chile", { destino_viagem: "Cancun" })],
    });
    await load(databaseLocal.pool);
    databaseLocal.abrirCartao({ id: "lead-B", titulo: "Viagem Bahia" });
    databaseLocal.editar("lead-B");

    const turnLocal = await load(databaseLocal.pool);
    expect(turnLocal!.valores).toEqual({ destino_viagem: "Cancun" });
    expect(turnLocal!.situacao.pendentes).toEqual([]);
  });
});

describe("(b) two open cards require selection without silent defaults", () => {
  it("fixes/writes nothing and reports missing selection", async () => {
    const databaseLocal2 = createDatabase({
      graph: graphOf("destino_viagem"),
      cartoes: [cardOf("lead-A", "Viagem Chile"), cardOf("lead-B", "Viagem Bahia")],
    });

    const stateLocal = await load(databaseLocal2.pool);
    expect(stateLocal!.negocio).toEqual({
      tipo: "ambiguo",
      candidatos: [
        { id: "lead-A", titulo: "Viagem Chile" },
        { id: "lead-B", titulo: "Viagem Bahia" },
      ],
    });
    expect(databaseLocal2.fixadoDe("enr-1")).toBeNull();

    const r = await reply(databaseLocal2.pool, stateLocal!, "Cancun");
    expect(r.concluiu).toBe(false);
    expect(databaseLocal2.cartao("lead-A").custom_fields).toEqual({});
    expect(databaseLocal2.cartao("lead-B").custom_fields).toEqual({});
    expect(databaseLocal2.fixadoDe("enr-1")).toBeNull();
  });

  it("turn block requires staff selection, not customer selection", async () => {
    const databaseLocal3 = createDatabase({
      graph: graphOf("destino_viagem"),
      cartoes: [cardOf("lead-A", "Viagem Chile"), cardOf("lead-B", "Viagem Bahia")],
    });
    const stateLocal2 = await load(databaseLocal3.pool);
    const block = renderBlocoDeAtendimento(stateLocal2!);
    expect(block).toContain("This contact has 2 open deals (Viagem Chile, Viagem Bahia) and this run isn't linked to one yet:");
    expect(block).toContain("Viagem Chile");
    expect(block).toContain("Viagem Bahia");
    expect(block).toContain("don't ask or record the deal answers — a person from the team chooses the deal on the contact's profile.");
  });

  it("UI receives PENDING choice with candidates only when needed", () => {
    const candidates: CandidatoAoNegocio[] = [
      { id: "lead-A", titulo: "Viagem Chile" },
      { id: "lead-B", titulo: "Viagem Bahia" },
    ];
    expect(resumoDoNegocio(candidates, null)).toEqual({
      vinculo: null,
      candidatos: candidates,
      escolha_pendente: true,
    });
    expect(resumoDoNegocio(candidates, "lead-B")).toEqual({
      vinculo: { id: "lead-B", titulo: "Viagem Bahia" },
      candidatos: candidates,
      escolha_pendente: false,
    });
  });
});

describe("(c) one card selects itself without asking", () => {
  it("pins card, skips UI selection and writes answer there", async () => {
    const databaseLocal4 = createDatabase({
      graph: graphOf("destino_viagem"),
      cartoes: [cardOf("lead-A", "Viagem Chile")],
    });
    const stateLocal3 = await load(databaseLocal4.pool);
    expect(stateLocal3!.negocio).toEqual({ tipo: "fixado", leadId: "lead-A", titulo: "Viagem Chile" });

    const summary = resumoDoNegocio([{ id: "lead-A", titulo: "Viagem Chile" }], "lead-A");
    expect(summary.escolha_pendente).toBe(false);
    expect(renderBlocoDeAtendimento(stateLocal3!)).not.toContain("negócios abertos");

    await reply(databaseLocal4.pool, stateLocal3!, "Cancun");
    expect(databaseLocal4.cartao("lead-A").custom_fields).toEqual({ destino_viagem: "Cancun" });
  });
});

describe("(d) execution end prevents next execution inheriting link", () => {
  it("new executions resolve and pin their OWN card", async () => {
    const databaseLocal5 = createDatabase({
      graph: graphOf("destino_viagem"),
      cartoes: [cardOf("lead-A", "Viagem Chile")],
    });
    await load(databaseLocal5.pool);
    expect(databaseLocal5.fixadoDe("enr-1")).toBe("lead-A");


    databaseLocal5.fecharCartao("lead-A");
    databaseLocal5.abrirCartao({ id: "lead-C", titulo: "Viagem Peru" });

    databaseLocal5.usarEnrollment("enr-2");
    const second = await load(databaseLocal5.pool);
    expect(second!.negocio).toEqual({ tipo: "fixado", leadId: "lead-C", titulo: "Viagem Peru" });
    expect(databaseLocal5.fixadoDe("enr-2")).toBe("lead-C");

    expect(databaseLocal5.fixadoDe("enr-1")).toBe("lead-A");


    databaseLocal5.abrirCartao({ id: "lead-D", titulo: "Viagem Atacama" });
    databaseLocal5.usarEnrollment("enr-3");
    const third = await load(databaseLocal5.pool);
    expect(third!.negocio!.tipo).toBe("ambiguo");
    expect(databaseLocal5.fixadoDe("enr-3")).toBeNull();
  });

  it("never-pinned enrollments never return another's link", async () => {
    const databaseLocal6 = createDatabase({
      graph: graphOf("destino_viagem"),
      cartoes: [cardOf("lead-A", "Viagem Chile")],
    });
    await fixarNegocioDoRoteiro(databaseLocal6.pool, { organizationId: ORG, enrollmentId: "enr-1", leadId: "lead-A" });
    expect(await lerNegocioFixado(databaseLocal6.pool, { organizationId: ORG, enrollmentId: "enr-1" })).toBe("lead-A");
    expect(await lerNegocioFixado(databaseLocal6.pool, { organizationId: ORG, enrollmentId: "enr-2" })).toBeNull();
  });
});

describe("(e) concurrent executions stay isolated; first link wins", () => {
  it("two executions write to their OWN cards", async () => {
    const databaseLocal7 = createDatabase({
      graph: graphOf("destino_viagem"),
      cartoes: [cardOf("lead-A", "Viagem Chile")],
    });
    await fixarNegocioDoRoteiro(databaseLocal7.pool, { organizationId: ORG, enrollmentId: "enr-1", leadId: "lead-A" });
    databaseLocal7.abrirCartao({ id: "lead-B", titulo: "Viagem Bahia" });
    await fixarNegocioDoRoteiro(databaseLocal7.pool, { organizationId: ORG, enrollmentId: "enr-2", leadId: "lead-B" });

    databaseLocal7.usarEnrollment("enr-1");
    const state1 = (await load(databaseLocal7.pool))!;
    databaseLocal7.usarEnrollment("enr-2");
    const state2 = (await load(databaseLocal7.pool))!;
    expect(state1.negocio).toEqual({ tipo: "fixado", leadId: "lead-A", titulo: "Viagem Chile" });
    expect(state2.negocio).toEqual({ tipo: "fixado", leadId: "lead-B", titulo: "Viagem Bahia" });

    await reply(databaseLocal7.pool, state1, "Cancun");
    await reply(databaseLocal7.pool, state2, "Salvador", "m2");

    expect(databaseLocal7.cartao("lead-A").custom_fields).toEqual({ destino_viagem: "Cancun" });
    expect(databaseLocal7.cartao("lead-B").custom_fields).toEqual({ destino_viagem: "Salvador" });
  });

  it("concurrent binding of SAME enrollment keeps first selection", async () => {
    const databaseLocal8 = createDatabase({
      graph: graphOf("destino_viagem"),
      cartoes: [cardOf("lead-A", "Viagem Chile"), cardOf("lead-B", "Viagem Bahia")],
    });
    const [one, two] = await Promise.all([
      fixarNegocioDoRoteiro(databaseLocal8.pool, { organizationId: ORG, enrollmentId: "enr-1", leadId: "lead-A" }),
      fixarNegocioDoRoteiro(databaseLocal8.pool, { organizationId: ORG, enrollmentId: "enr-1", leadId: "lead-B" }),
    ]);
    expect(one).toBe("lead-A");
    expect(two).toBe("lead-A");
    expect(databaseLocal8.fixadoDe("enr-1")).toBe("lead-A");
    expect(databaseLocal8.eventos.filter((e) => e.tipo === "roteiro_negocio")).toHaveLength(1);
  });
});

describe("(f) preserved authorship", () => {
  it("card writes preserve authorship without inventing activities", async () => {
    const databaseLocal9 = createDatabase({
      graph: graphOf("destino_viagem"),
      cartoes: [cardOf("lead-A", "Viagem Chile")],
    });
    const stateLocal4 = await load(databaseLocal9.pool);
    await reply(databaseLocal9.pool, stateLocal4!, "Cancun");

    const write = databaseLocal9.sqls.find((s) => /update crm_leads/.test(s))!;
    expect(write).not.toMatch(/created_by|owner_user_id|owner_agent_id/);
    expect(databaseLocal9.sqls.some((s) => /insert into crm_lead_activities/i.test(s))).toBe(false);

    const eventOfLink = databaseLocal9.eventos.find((e) => e.tipo === "roteiro_negocio")!;
    expect(Object.keys(eventOfLink.payload)).toEqual(["lead_id"]);
  });
});

describe("zero cards: explains action when no open deal exists", () => {
  it("no pin/write; block explains missing question destination", async () => {
    const databaseLocal10 = createDatabase({ graph: graphOf("destino_viagem"), cartoes: [] });
    const stateLocal5 = await load(databaseLocal10.pool);
    expect(stateLocal5!.negocio).toEqual({ tipo: "nenhum" });
    const blockLocal = renderBlocoDeAtendimento(stateLocal5!);
    expect(blockLocal).toContain("This contact has no open deal:");

    await reply(databaseLocal10.pool, stateLocal5!, "Cancun");
    expect(databaseLocal10.sqls.some((s) => /update crm_leads/.test(s))).toBe(false);
    expect(databaseLocal10.sqls.some((s) => /update contacts/.test(s))).toBe(false);
  });
});

describe("resolverVinculoDoNegocio — pure rule", () => {
  it("zero means none, one pinned, two-plus ambiguous, never most recent", () => {
    expect(resolverVinculoDoNegocio([])).toEqual({ tipo: "nenhum" });
    expect(resolverVinculoDoNegocio([{ id: "a", titulo: "A" }])).toEqual({ tipo: "fixado", leadId: "a", titulo: "A" });
    expect(
      resolverVinculoDoNegocio([
        { id: "a", titulo: "A" },
        { id: "b", titulo: "B" },
      ]),
    ).toEqual({
      tipo: "ambiguo",
      candidatos: [
        { id: "a", titulo: "A" },
        { id: "b", titulo: "B" },
      ],
    });
  });
});
