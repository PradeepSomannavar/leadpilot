import { beforeEach, describe, expect, it, vi } from "vitest";

const SECRET = "segredo-de-cron-do-teste";

vi.mock("@/lib/env", () => ({
  env: { INTERNAL_CRON_SECRET: SECRET, INTERNAL_SECRET: "" },
}));

const auditou = vi.fn();
vi.mock("@/lib/audit", () => ({ audit: (...args: unknown[]) => auditou(...args) }));
vi.mock("@/lib/logger", () => ({
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));

type Row = Record<string, unknown>;

interface Database {
  agent_cases: Row[];
  agent_inbox_items: Row[];
  passagens_de_atendimento: Row[];
}

interface RecordLocal {
  inserts: Array<{ tabela: string; linha: Row }>;
  updates: Array<{ tabela: string; patch: Row; filtros: Array<[string, unknown]> }>;
  consultas: Array<{ tabela: string; filtros: Array<[string, unknown]> }>;
}

const database: Database = { agent_cases: [], agent_inbox_items: [], passagens_de_atendimento: [] };
const record: RecordLocal = { inserts: [], updates: [], consultas: [] };

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    rpc: (name: string) =>
      Promise.resolve(
        name === "fn_casos_parados_para_lembrar"
          ? { data: database.agent_cases.filter((c) => c.status === "awaiting_human"), error: null }
          : { data: null, error: { message: `rpc inesperada: ${name}` } },
      ),
    from: (table: keyof Database) => {
      let rows = [...(database[table] ?? [])];
      let limit = Infinity;
      const filters: Array<[string, unknown]> = [];
      let modo: "select" | "insert" | "update" = "select";
      let patch: Row = {};

      const chain: Record<string, unknown> = {
        select: () => {
          record.consultas.push({ tabela: table, filtros: filters });
          return chain;
        },
        insert: (row: Row) => {
          modo = "insert";
          record.inserts.push({ tabela: table, linha: row });
          database[table].push({ id: `novo-${database[table].length}`, status: "open", ...row });
          return chain;
        },
        update: (p: Row) => {
          modo = "update";
          patch = p;
          return chain;
        },
        eq: (col: string, val: unknown) => {
          filters.push([col, val]);
          rows = rows.filter((l) => l[col] === val);
          return chain;
        },
        is: (col: string, val: unknown) => {
          filters.push([`is:${col}`, val]);
          rows = rows.filter((l) => (l[col] ?? null) === val);
          return chain;
        },
        lt: (col: string, val: unknown) => {
          filters.push([`lt:${col}`, val]);
          rows = rows.filter((l) => (l[col] as number | string) < (val as number | string));
          return chain;
        },
        order: (col: string, o: { ascending: boolean }) => {
          rows = [...rows].sort(
            (x, y) => String(x[col]).localeCompare(String(y[col])) * (o.ascending ? 1 : -1),
          );
          return chain;
        },
        limit: (n: number) => {
          limit = n;
          return chain;
        },
        maybeSingle: () => Promise.resolve({ data: rows[0] ?? null, error: null }),
        then: (response: (v: unknown) => unknown) => {
          if (modo === "update") {
            record.updates.push({ tabela: table, patch, filtros: filters });
            for (const l of rows) Object.assign(l, patch);
          }
          return Promise.resolve({ data: rows.slice(0, limit), error: null }).then(response);
        },
      };
      return chain;
    },
  }),
}));

const ORG = "org-1";
const CONVERSATION = "conv-1";
const YESTERDAY = new Date(Date.now() - 30 * 60 * 60 * 1000).toISOString();
const NOW = new Date().toISOString();

function handoff(over: Row = {}): Row {
  return {
    id: "p1",
    organization_id: ORG,
    conversation_id: CONVERSATION,
    criado_em: YESTERDAY,
    reconhecido_em: null,
    cobrancas: 0,
    ...over,
  };
}

async function run() {
  const { GET } = await import("@/app/api/v1/cron/case-stale-watcher/route");
  const response = await GET({ headers: new Headers({ authorization: `Bearer ${SECRET}` }) } as never);
  return { status: response.status, body: (await response.json()) as { data?: Record<string, number> } };
}

beforeEach(() => {
  auditou.mockClear();
  database.agent_cases = [];
  database.agent_inbox_items = [];
  database.passagens_de_atendimento = [];
  record.inserts = [];
  record.updates = [];
  record.consultas = [];
});

describe("the watchman charges the ticket that no one assumed", () => {
  it("passage stopped for more than a day becomes a notice at Central, pointing to CONVERSA", async () => {
    database.passagens_de_atendimento = [handoff()];

    const { status, body } = await run();

    expect(status).toBe(200);
    expect(body.data?.passagens_cobradas).toBe(1);
    const inserido = record.inserts.find((i) => i.tabela === "agent_inbox_items");
    expect(inserido?.linha).toMatchObject({
      organization_id: ORG,
      kind: "handoff",
      ref_kind: "conversation",
      ref_id: CONVERSATION,
    });
  });

  it("ALREADY recognized ticket is not charged - someone assumed", async () => {
    database.passagens_de_atendimento = [handoff({ reconhecido_em: NOW })];

    const { body } = await run();

    expect(body.data?.passagens_cobradas).toBe(0);
    expect(record.inserts.filter((i) => i.tabela === "agent_inbox_items")).toEqual([]);
  });

  it("RECENT ticket is not charged — silence for an hour is not abandonment", async () => {
    database.passagens_de_atendimento = [handoff({ criado_em: NOW })];

    const { body } = await run();

    expect(body.data?.passagens_cobradas).toBe(0);
  });

  it("on the third warning it stops — alarm that never shuts up teaches you to ignore the right alarm", async () => {
    database.passagens_de_atendimento = [handoff({ cobrancas: 3 })];

    const { body } = await run();

    expect(body.data?.passagens_cobradas).toBe(0);
  });

  it("each charge increases the counter for THAT ticket", async () => {
    database.passagens_de_atendimento = [handoff({ cobrancas: 1 })];

    await run();

    const counter = record.updates.find(
      (u) => u.tabela === "passagens_de_atendimento" && "cobrancas" in u.patch,
    );
    expect(counter?.patch.cobrancas).toBe(2);


    expect(counter?.filtros).toContainEqual(["organization_id", ORG]);
  });

  it("ALREADY OPEN notice of that conversation is REUSED, not duplicated", async () => {


    database.agent_inbox_items = [
      {
        id: "i1",
        organization_id: ORG,
        kind: "handoff",
        ref_kind: "conversation",
        ref_id: CONVERSATION,
        status: "open",
        created_at: YESTERDAY,
      },
    ];
    database.passagens_de_atendimento = [handoff()];

    const { body } = await run();

    expect(body.data?.passagens_cobradas).toBe(1);
    expect(record.inserts.filter((i) => i.tabela === "agent_inbox_items")).toEqual([]);
    expect(
      record.updates.some((u) => u.tabela === "agent_inbox_items"),
      "o aviso aberto não foi atualizado — a cobrança não diria nada de novo",
    ).toBe(true);
  });

  it("notice RESOLVED without anyone assuming it is REOPENED", async () => {
    database.agent_inbox_items = [
      {
        id: "i1",
        organization_id: ORG,
        kind: "handoff",
        ref_kind: "conversation",
        ref_id: CONVERSATION,
        status: "resolved",
        resolved_at: NOW,
        created_at: YESTERDAY,
      },
    ];
    database.passagens_de_atendimento = [handoff()];

    await run();

    const reabertura = record.updates.find((u) => u.tabela === "agent_inbox_items");
    expect(reabertura?.patch).toMatchObject({ status: "open", resolved_at: null });
  });

  it("the round that didn't charge anyone DOES NOT audit", async () => {
    database.passagens_de_atendimento = [handoff({ reconhecido_em: NOW })];

    await run();

    expect(auditou).not.toHaveBeenCalled();
  });

  it("the round that charged AUDITA, with its own code and count", async () => {
    database.passagens_de_atendimento = [handoff()];

    await run();

    expect(auditou).toHaveBeenCalledTimes(1);
    expect(auditou.mock.calls[0]?.[0]).toMatchObject({
      action: "ai.passagem_parada_cobrada",
      metadata: { cobradas: 1 },
    });
  });

  it("the CASOS arm is still standing — the second did not replace the first", async () => {
    database.agent_cases = [
      {
        id: "c1",
        organization_id: ORG,
        title: "Cliente quer trocar o produto",
        opened_at: YESTERDAY,
        followup_attempts: 0,
        cobrancas_na_espera: 0,
        teto: 3,
        status: "awaiting_human",
      },
    ];

    const { body } = await run();

    expect(body.data?.avisados).toBe(1);
    expect(
      record.inserts.find((i) => i.tabela === "agent_inbox_items")?.linha,
    ).toMatchObject({ kind: "case_stale", ref_kind: "agent_case" });
  });
});
