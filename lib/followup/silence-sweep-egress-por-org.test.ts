import { describe, expect, it } from "vitest";

import { createSupabaseSilenceSweepDb, runSilenceSweep, type SilenceSweepDb } from "./silence-sweep";

const ORG = "org-1";
const ORG_B = "org-2";
const NOW = new Date("2026-11-03T12:00:00.000Z");
const CUTOFF = new Date(NOW.getTime() - 120 * 60_000).toISOString();


const GRAPH = {
  nodes: [
    { id: "t1", type: "trigger", label: "Start", position: { x: 0, y: 0 }, config: {} },
    { id: "e1", type: "end", label: "End", position: { x: 0, y: 0 }, config: { outcome: "converted" } },
  ],
  edges: [{ id: "t1-e1", source: "t1", target: "e1", priority: 0, condition: { type: "always" } }],
};

function fakeAdmin(tables: Record<string, unknown[]>) {
  const queries = new Map<string, number>();
  const chain = (table: string): unknown =>
    new Proxy(
      {},
      {
        get(_target, prop) {
          if (prop === "then") {
            return (resolve: (value: unknown) => unknown) => resolve({ data: tables[table] ?? [], error: null });
          }
          if (prop === "single" || prop === "maybeSingle") {
            return async () => ({ data: (tables[table] ?? [])[0] ?? null, error: null });
          }
          return () => chain(table);
        },
      },
    );

  return {
    admin: {
      from: (tableLocal: string) => {
        queries.set(tableLocal, (queries.get(tableLocal) ?? 0) + 1);
        return chain(tableLocal);
      },
    } as never,
    consultas: (tableLocal2: string) => queries.get(tableLocal2) ?? 0,
  };
}

function conversation(opts: {
  contactId: string;
  conversationId: string;
  organizationId?: string;
  inbound: string;
  bloqueado?: boolean;
}) {
  return {
    id: opts.conversationId,
    service_revision: 1,
    current_demanda_id: null,
    demandas: null,
    status: "open",
    assignee_kind: null,
    bot_silenced_until: null,
    last_outbound_at: null,
    contact_id: opts.contactId,
    last_inbound_at: opts.inbound,
    channel_session_id: "canal-1",
    messages: [
      {
        organization_id: opts.organizationId ?? ORG,
        contact_id: opts.contactId,
        conversation_id: opts.conversationId,
        service_revision: 1,
        demanda_id: null,
        demanda_revision: null,
        sent_at: opts.inbound,
      },
    ],
    contacts: {
      tags: [],
      is_blocked: opts.bloqueado ?? false,
      ai_authorized_at: null,
      phone_number: "+558****0000",
      force_human: false,
      ai_opt_out: false,
    },
    sessao: { metadata: {} },
    organizations: { status: "active", settings: {} },
  };
}


const CONVERSATIONS = [
  conversation({ contactId: "c-silencioso", conversationId: "conv-1", inbound: "2026-09-01T10:00:00.000Z" }),
  conversation({ contactId: "c-recente", conversationId: "conv-2", inbound: "2026-11-03T11:30:00.000Z" }),
  conversation({ contactId: "c-bloqueado", conversationId: "conv-3", inbound: "2026-09-01T10:00:00.000Z", bloqueado: true }),
];

function pointer(id: string, orgId = ORG) {
  return {
    id,
    organization_id: orgId,
    active_version_id: `versao-${id}`,
    trigger_config: { kind: "silence", params: { threshold_minutes: 120 } },
    surface: null,
    handoff_policy: "pause",
  };
}

const FIVE_POINTERS = ["p1", "p2", "p3", "p4", "p5"].map((id) => pointer(id));


const GATE = { loadEnabledPublishedFollowupAgents: async () => [] };


interface Effect {
  pointer_id: string;
  contact_id: string;
  version_id: string;
  agent_id: string | null;
  next_eval_at: string;
}

function buildDb(pointers: unknown[], conversationsLocal: unknown[] = CONVERSATIONS) {
  const { admin, consultas: queriesLocal } = fakeAdmin({
    followup_flow_pointers: pointers,
    followup_flow_versions: [{ graph: GRAPH }],
    conversations: conversationsLocal,
  });
  const adapter = createSupabaseSilenceSweepDb(admin);
  const effects: Effect[] = [];
  const db: SilenceSweepDb = {
    ...adapter,
    insertEnrollment: async (input) => {
      effects.push({
        pointer_id: input.pointer_id,
        contact_id: input.contact_id,
        version_id: input.version_id,
        agent_id: input.agent_id,
        next_eval_at: input.next_eval_at,
      });
      return { inserted: true };
    },
  };
  return { db, efeitos: effects, consultas: queriesLocal };
}

describe("#4311 — one conversation query per organization, never per pointer", () => {
  it("five SAME-organization pointers read conversations ONCE per sweep window", async () => {
    const { admin, consultas: queriesLocal2 } = fakeAdmin({ conversations: CONVERSATIONS });
    const db = createSupabaseSilenceSweepDb(admin);
    db.iniciarVarreduraDaLeitura!();

    for (const id of ["p1", "p2", "p3", "p4", "p5"]) {
      await db.loadSilentContactIds(ORG, CUTOFF, [], undefined);
      expect(id).toBeTruthy();
    }
    db.encerrarVarreduraDaLeitura!();

    expect(queriesLocal2("conversations")).toBe(1);
  });

  it("TWO organizations read once each, twice total", async () => {
    const { admin, consultas: queriesLocal3 } = fakeAdmin({ conversations: CONVERSATIONS });
    const db = createSupabaseSilenceSweepDb(admin);
    db.iniciarVarreduraDaLeitura!();

    await db.loadSilentContactIds(ORG, CUTOFF, [], undefined);
    await db.loadSilentContactIds(ORG, CUTOFF, [], undefined);
    await db.loadSilentContactIds(ORG, CUTOFF, [], undefined);
    await db.loadSilentContactIds(ORG_B, CUTOFF, [], undefined);
    await db.loadSilentContactIds(ORG_B, CUTOFF, [], undefined);
    db.encerrarVarreduraDaLeitura!();

    expect(queriesLocal3("conversations")).toBe(2);
  });

  it("OUTSIDE window reads current database per call, matching e2e contract", async () => {
    const { admin, consultas: queriesLocal4 } = fakeAdmin({ conversations: CONVERSATIONS });
    const db = createSupabaseSilenceSweepDb(admin);

    await db.loadSilentContactIds(ORG, CUTOFF, [], undefined);
    await db.loadSilentContactIds(ORG, CUTOFF, [], undefined);

    expect(queriesLocal4("conversations")).toBe(2);


    db.iniciarVarreduraDaLeitura!();
    await db.loadSilentContactIds(ORG, CUTOFF, [], undefined);
    await db.loadSilentContactIds(ORG, CUTOFF, [], undefined);
    db.encerrarVarreduraDaLeitura!();
    await db.loadSilentContactIds(ORG, CUTOFF, [], undefined);
    expect(queriesLocal4("conversations")).toBe(4);
  });

  it("five-pointer sweep preserves SAME enrollment effects without skipping pointers", async () => {


    const before: Effect[] = [];
    let queriesBefore = 0;
    for (const p of FIVE_POINTERS) {
      const round = buildDb([p]);
      const summary = await runSilenceSweep({ db: round.db, gateDb: GATE, clock: () => NOW });
      expect(summary.pointers_scanned).toBe(1);
      expect(summary.enrolled).toBe(1);
      before.push(...round.efeitos);
      queriesBefore += round.consultas("conversations");
    }
    expect(queriesBefore).toBe(5);



    const after = buildDb(FIVE_POINTERS);
    const summary = await runSilenceSweep({ db: after.db, gateDb: GATE, clock: () => NOW });

    expect(after.consultas("conversations")).toBe(1);
    expect(summary.pointers_scanned).toBe(5);
    expect(summary.pointers_failed).toBe(0);
    expect(summary.enrolled).toBe(5);

    const key = (e: Effect) => `${e.pointer_id}:${e.contact_id}:${e.version_id}:${e.agent_id}:${e.next_eval_at}`;
    expect(after.efeitos.map(key).sort()).toEqual(before.map(key).sort());

    expect(new Set(after.efeitos.map((e) => e.pointer_id))).toEqual(new Set(FIVE_POINTERS.map((p) => p.id)));

    expect(new Set(after.efeitos.map((e) => e.contact_id))).toEqual(new Set(["c-silencioso"]));
  });

  it("failed reads are not memoized; next pointer retries", async () => {
    let calls = 0;
    const chain: unknown = new Proxy(
      {},
      {
        get(_target, prop) {
          if (prop === "then") {
            calls += 1;
            return (resolve: (value: unknown) => unknown) =>
              resolve(calls === 1 ? { data: null, error: { message: "timeout" } } : { data: [], error: null });
          }
          return () => chain;
        },
      },
    );
    const db = createSupabaseSilenceSweepDb({ from: () => chain } as never);

    await expect(db.loadSilentContactIds(ORG, CUTOFF, [], undefined)).rejects.toThrow("timeout");
    await expect(db.loadSilentContactIds(ORG, CUTOFF, [], undefined)).resolves.toEqual([]);
    expect(calls).toBe(2);
  });
});
