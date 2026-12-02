import { describe, expect, it } from "vitest";

import { runAgentTurn } from "@/lib/agent-engine/agent/inbound-turn";
import { getLeadContext } from "@/lib/agent-engine/edge/crm/get-lead-context";

const ORG = "22222222-2222-4222-8222-222222222222";
const CONTACT = "33333333-3333-4333-8333-333333333333";
const CONVERSATION = "55555555-5555-4555-8555-555555555555";


const READINGS: Array<[string, (sql: string) => boolean]> = [
  ["prospeccao", (s) => s.includes("prospecting_candidates")],
  ["playbook", (s) => s.includes("playbook_pointers")],
  ["skills", (s) => s.includes("skill_pointers")],
  ["memoria_doc", (s) => s.includes("org_memory_pointers")],
  ["memoria_entradas", (s) => s.includes("org_memory_entries")],
  ["checkpoint", (s) => s.includes("from lead_checkpoints")],
  ["lead_state", (s) => s.includes("from lead_state")],
  ["mensagem_do_job", (s) => s.includes("from messages") && /and id = \$3/.test(s)],
  ["historico", (s) => s.includes("from messages") && s.includes("media_mime")],
  ["contato", (s) => /from contacts where organization_id = \$1 and id = \$2/.test(s)],
  ["conversa", (s) => s.includes("from conversations") && s.includes("is_group = false")],
  ["desfechos", (s) => s.includes("from demandas")],
  ["decisao", (s) => s.includes("crm_lead_activities")],
  ["proposta", (s) => s.includes("crm_proposals")],
  ["indice_notas", (s) => s.includes("select id, headline from lead_notes")],
  ["compromissos", (s) => s.includes("calendar_app")],
  ["ids_notas", (s) => s.includes("select id from lead_notes")],
];

const ROW_CONTACT = {
  name: "Client", display_name: null, email: null, phone_number: "5511999999999", tags: [],
  is_blocked: false, is_personal: false, source: "whatsapp", consent: null, is_anonymized: false,
};

function poolThatNotes(opts: { decisaoFalha?: boolean } = {}) {
  const events: Array<{ nome: string; tipo: "inicio" | "fim" }> = [];
  let inVoo = 0;
  let maxInVoo = 0;
  const query = async (sql: string) => {
    const name = READINGS.find(([, home]) => home(sql))?.[0] ?? `outra: ${sql.replace(/\s+/g, " ").slice(0, 40)}`;
    events.push({ nome: name, tipo: "inicio" });
    inVoo += 1;
    maxInVoo = Math.max(maxInVoo, inVoo);
    try {
      await new Promise((r) => setTimeout(r, 2));
      if (name === "decisao" && opts.decisaoFalha) throw new Error("conexão caiu");
      if (name === "playbook") return { rows: [{ layer: "platform", version_id: "v1", content: "plataforma" }] };
      if (name === "contato") return { rows: [ROW_CONTACT] };
      if (name === "conversa") return { rows: [{ id: CONVERSATION }] };
      return { rows: [] };
    } finally {
      inVoo -= 1;
      events.push({ nome: name, tipo: "fim" });
    }
  };
  const position = (name: string, type: "inicio" | "fim"): number => {
    const i = events.findIndex((e) => e.nome === name && e.tipo === type);
    if (i === -1) throw new Error(`a leitura "${name}" não aconteceu`);
    return i;
  };
  return {
    db: { query },
    eventos: events,
    maxEmVoo: () => maxInVoo,

    juntas: (...names: string[]) =>
      Math.max(...names.map((n) => position(n, "inicio"))) < Math.min(...names.map((n) => position(n, "fim"))),

    depois: (a: string, b: string) => position(a, "inicio") > position(b, "fim"),
  };
}

const deps = {
  log: { info() {}, warn() {}, error() {}, debug() {} },
  llmCfg: {},
  crmCfg: {},
  knobs: { maxSteps: 1 },
  clock: () => new Date("2026-10-06T15:00:00Z"),
};

async function shiftUntilTemplate(pool: ReturnType<typeof poolThatNotes>) {
  const job = {
    id: "11111111-1111-4111-8111-111111111111",
    organization_id: ORG,
    contact_id: CONTACT,
    kind: "inbound_turn",
    payload: {},
    attempts: 1,
    claimed_by: "w",
    claimed_at: new Date(),
  };
  await expect(
    runAgentTurn(deps as never, job as never, pool.db as never, { workerId: "w" }, {
      resolvedAgent: {
        config: {
          agentId: "agente-1", versionId: "v1", operationMode: "automatic", pausedAt: null,
          systemPrompt: "persona", toolIds: [], casesEnabled: false,
          historyMessageWindow: 20, historyTokenWindow: 1000,
        },
        routerId: null, intentName: null, confidence: null, outcome: "fallback",
      },
      channelSessionId: "44444444-4444-4444-8444-444444444444",
      conversationId: CONVERSATION,
      inboundMessageId: "66666666-6666-4666-8666-666666666666",
      buildOpening: () => "",
    } as never),

  ).rejects.toThrow(/resolving the LLM config/);
}

describe("inbound shift — opening readings", () => {
  it("the four opening rails run together", async () => {
    const pool = poolThatNotes();
    await shiftUntilTemplate(pool);
    expect(pool.juntas("prospeccao", "skills", "memoria_doc", "checkpoint")).toBe(true);
  });

  it("within each track, the second reading awaits the first — the playbook awaits prospecting", async () => {
    const pool = poolThatNotes();
    await shiftUntilTemplate(pool);

    expect(pool.depois("playbook", "prospeccao")).toBe(true);
    expect(pool.depois("memoria_entradas", "memoria_doc")).toBe(true);
    expect(pool.depois("lead_state", "checkpoint")).toBe(true);
    expect(pool.depois("mensagem_do_job", "skills")).toBe(true);
  });

  it("the lead context starts with the contact and only then opens the four readings together", async () => {
    const pool = poolThatNotes();
    await shiftUntilTemplate(pool);
    for (const reading of ["historico", "desfechos", "decisao", "proposta"]) {
      expect(pool.depois(reading, "contato"), reading).toBe(true);
    }
    expect(pool.juntas("historico", "desfechos", "decisao", "proposta")).toBe(true);
  });

  it("lead memory (index, appointments, ids) runs together", async () => {
    const pool = poolThatNotes();
    await shiftUntilTemplate(pool);
    expect(pool.juntas("indice_notas", "compromissos", "ids_notas")).toBe(true);
  });

  it("never more than 4 in-flight consultations per shift", async () => {
    const pool = poolThatNotes();
    await shiftUntilTemplate(pool);
    expect(pool.maxEmVoo()).toBeLessThanOrEqual(4);

    expect(pool.maxEmVoo()).toBeGreaterThan(1);
  });
});

describe("getLeadContext — without the job conversation", () => {
  const INPUT = { tenantId: ORG, leadId: CONTACT, conversationId: null, fuso: "America/Sao_Paulo" };
  const KNOBS = { historyLimit: 20, maxTokens: 1000 };

  it("history and outcomes await the resolved conversation; decision and proposal", async () => {
    const pool = poolThatNotes();
    const r = await getLeadContext(pool.db as never, {} as never, INPUT, KNOBS);
    expect(r.ok).toBe(true);
    expect(pool.depois("historico", "conversa")).toBe(true);
    expect(pool.depois("desfechos", "conversa")).toBe(true);
    expect(pool.juntas("conversa", "decisao", "proposta")).toBe(true);
    expect(pool.juntas("historico", "desfechos")).toBe(true);
    expect(pool.maxEmVoo()).toBeLessThanOrEqual(4);
  });

  it("failure of the decision continues to overthrow the context, as in series", async () => {
    const pool = poolThatNotes({ decisaoFalha: true });
    await expect(getLeadContext(pool.db as never, {} as never, INPUT, KNOBS)).rejects.toThrow(
      "conexão caiu",
    );
  });
});
