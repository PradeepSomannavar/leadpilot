import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const SECRET = "segredo-do-cron";
const ORG = "22222222-2222-4222-8222-222222222222";
const PERSON = "11111111-1111-4111-8111-111111111111";
const PERSON_B = "99999999-9999-4999-8999-999999999999";
const CONVERSATION = "44444444-4444-4444-8444-444444444444";
const CONTACT = "66666666-6666-4666-8666-666666666666";
const CHANNEL = "77777777-7777-4777-8777-777777777777";
const EVENT = "88888888-8888-4888-8888-888888888888";

const min = (n: number) => new Date(Date.now() - n * 60_000).toISOString();



const auditar = vi.fn();
const errorOfLog = vi.fn();
const decide = vi.fn();
const eligible = vi.fn();

type Row = Record<string, unknown>;
interface Filter {
  metodo: "not" | "is" | "in" | "eq" | "lte" | "or";
  args: unknown[];
}

let trail: Array<{ tipo: "update" | "rpc"; nome: string; valores?: Row }>;
let database: Record<string, Row[]>;

let queries: Record<string, number>;
let rpcs: Array<{ fn: string; args: Row }>;

let responses: Record<string, () => { data: unknown; error: { message: string } | null }>;

let errorOfUpdate: Record<string, string>;

const SQL_NULL = Symbol("SQL NULL");
const isNull = (column: string, v: unknown): boolean =>
  v === SQL_NULL || (!column.includes("->") && v === null);

function browseJsonb(column: string, row: Row): unknown {
  const parts = column.split(/(->>|->)/);
  let current: unknown = row[parts[0] ?? ""];
  if (current === undefined) return SQL_NULL;
  for (let i = 1; i < parts.length; i += 2) {
    const seta = parts[i];
    const key = parts[i + 1] ?? "";
    if (current === null || typeof current !== "object") return SQL_NULL;
    const next = (current as Row)[key];
    if (next === undefined) return SQL_NULL;
    if (seta === "->>") {
      if (i + 2 < parts.length) throw new Error(`caminho jsonb inválido: ${column}`);
      return next === null ? SQL_NULL : typeof next === "string" ? next : JSON.stringify(next);
    }
    current = next;
  }
  return current;
}

function passes(f: Filter, row: Row): boolean {
  const [column, a, b] = f.args as [string, unknown, unknown];
  switch (f.metodo) {
    case "not":


      if (a !== "is" || b !== null) throw new Error(`not(${String(a)}) não modelado`);
      return !isNull(column, browseJsonb(column, row));
    case "is":
      if (a !== null) throw new Error(`is(${String(a)}) não modelado`);
      return isNull(column, browseJsonb(column, row));
    case "eq":
      return browseJsonb(column, row) === a;
    case "in":
      return (a as unknown[]).includes(browseJsonb(column, row));
    case "lte":
      return String(browseJsonb(column, row)) <= String(b);
    case "or": {
      const [expression] = f.args as [string];
      return expression.split(",").some((clause) => {
        const m = /^([a-z_]+)\.(is\.null|lte\.(.+)|eq\.(.+))$/.exec(clause);
        if (!m) throw new Error(`or não modelado: ${clause}`);
        const value = String(browseJsonb(m[1]!, row));
        if (m[2] === "is.null") return isNull(m[1]!, browseJsonb(m[1]!, row));
        if (m[3] !== undefined) return value <= m[3];
        return value === m[4];
      });
    }
  }
}

function resolve(
  table: string,
  operation: "select" | "update",
  values: Row | null,
  filters: readonly Filter[],
  order: ReadonlyArray<{ coluna: string; ascending: boolean }>,
  limit: number | null,
): { data: unknown; error: { message: string } | null } {
  const rows = database[table] ?? [];
  if (operation === "update") {
    trail.push({ tipo: "update", nome: table, valores: values ?? {} });
    const errorLocal = errorOfUpdate[table];
    if (errorLocal) return { data: null, error: { message: errorLocal } };
    const target = rows.filter((l) => filters.every((f) => passes(f, l)));
    for (const row of target) Object.assign(row, values ?? {});
    return { data: target.map((l) => ({ ...l })), error: null };
  }
  let out = rows.filter((l) => filters.every((f) => passes(f, l)));
  if (order.length > 0) {
    out = [...out].sort((x, y) => {
      for (const o of order) {
        const vx = String(browseJsonb(o.coluna, x));
        const vy = String(browseJsonb(o.coluna, y));
        if (vx !== vy) return (vx < vy ? -1 : 1) * (o.ascending ? 1 : -1);
      }
      return 0;
    });
  }
  if (limit !== null) out = out.slice(0, limit);
  return { data: out, error: null };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function chainLocal(table: string, operation: "select" | "update", values: Row | null): any {
  const filters: Filter[] = [];
  const order: Array<{ coluna: string; ascending: boolean }> = [];
  let limit: number | null = null;
  const result = () => resolve(table, operation, values, filters, order, limit);
  const record =
    (metodo: Filter["metodo"]) =>
    (...args: unknown[]) => {
      filters.push({ metodo, args });
      return chain;
    };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const chain: any = {
    select: () => chain,
    update: (v: Row) => chainLocal(table, "update", v),
    not: record("not"),
    is: record("is"),
    in: record("in"),
    eq: record("eq"),
    lte: record("lte"),
    or: record("or"),
    order: (column: string, opts?: { ascending?: boolean }) => {
      order.push({ coluna: column, ascending: opts?.ascending !== false });
      return chain;
    },
    limit: (n: number) => {
      limit = n;
      return chain;
    },
    maybeSingle: () => {
      const { data, error } = result();
      return Promise.resolve({
        data: Array.isArray(data) ? (data[0] ?? null) : data,
        error,
      });
    },
    then: (response: (v: unknown) => unknown, rej?: (e: unknown) => unknown) =>
      Promise.resolve(result()).then(response, rej),
  };
  return chain;
}

vi.mock("@/lib/env", () => ({ env: { INTERNAL_CRON_SECRET: "segredo-do-cron", INTERNAL_SECRET: "" } }));
vi.mock("@/lib/audit", () => ({ audit: (...a: unknown[]) => auditar(...a) }));
vi.mock("@/lib/logger", () => ({
  logger: { error: (...a: unknown[]) => errorOfLog(...a), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));
vi.mock("@/lib/routing/decide", () => ({
  decideRouting: (...a: unknown[]) => decide(...a),
  resolverRoteamentoPorNumero: (config: { mode: string }, rule?: { distribution_mode?: string; default_assignee_user_id?: string | null } | null) => ({
    mode: rule?.distribution_mode ?? config.mode,
    defaultAssigneeUserId: rule?.default_assignee_user_id ?? null,
  }),
}));
vi.mock("@/lib/routing/eligibles", () => ({
  InvalidRoutingChannel: class InvalidRoutingChannel extends Error {},
  loadEligibleAttendants: (...a: unknown[]) => eligible(...a),
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      queries[table] = (queries[table] ?? 0) + 1;
      return chainLocal(table, "select", null);
    },
    rpc: (fn: string, args: Row) => {
      trail.push({ tipo: "rpc", nome: fn });
      rpcs.push({ fn, args });
      return Promise.resolve(responses[fn] ? responses[fn]() : { data: null, error: null });
    },
  }),
}));

import { GET } from "@/app/api/v1/cron/rodizio-devolucao/route";
import { CHAVE_DA_DEVOLUCAO_AO_RODIZIO } from "@/lib/escalacao/devolucao-ao-rodizio";
import { runRoutingWorker } from "@/lib/routing/worker";

function call(secret = SECRET): Promise<Response> {
  return GET(
    new NextRequest("http://local/api/v1/cron/rodizio-devolucao", {
      headers: secret ? { authorization: `Bearer ${secret}` } : {},
    }),
  );
}

const bodyOf = async (response: Response) =>
  ((await response.json()) as { data: Record<string, number> }).data;

function conversation(overwrites: Row = {}): Row {
  return {
    id: CONVERSATION,
    organization_id: ORG,
    status: "claimed",
    assigned_to_user_id: PERSON,
    metadata: {},
    is_group: false,
    ...overwrites,
  };
}

function eventOfDelivery(minutesBehind: number): Row {
  return { conversation_id: CONVERSATION, reason: "routing", created_at: min(minutesBehind) };
}

function message(minutesBehind: number): Row {
  return {
    organization_id: ORG,
    conversation_id: CONVERSATION,
    direction: "outbound",
    sent_via: "user",
    created_at: min(minutesBehind),
  };
}

beforeEach(() => {
  auditar.mockReset();
  errorOfLog.mockReset();
  decide.mockReset();
  eligible.mockReset();
  trail = [];
  queries = {};
  rpcs = [];
  errorOfUpdate = {};
  responses = {
    fn_conversation_assign: () => ({ data: [{ id: CONVERSATION, assigned_to_user_id: null }], error: null }),
    fn_request_channel_routing: () => ({ data: null, error: null }),
    fn_channel_routing_claim: () => ({ data: "assigned", error: null }),
  };
  database = {
    organizations: [{ id: ORG, settings: { routing: { unanswered_return_minutes: 60 } } }],
    conversations: [conversation()],
    conversation_assignment_events: [eventOfDelivery(90)],
    messages: [],
    event_log: [],
    contacts: [],
    crm_leads: [],
  };
});

describe("GET /api/v1/cron/rodizio-devolucao", () => {
  it("without the secret: 403, and the bank isn't even open", async () => {
    const response = await call("");
    expect(response.status).toBe(403);
    expect(queries).toEqual({});
    expect(trail).toEqual([]);
  });

  it("returns without human response: marks, releases the owner and asks for the rotation — IN THIS order —, and audits", async () => {
    const response = await call();
    expect(response.status).toBe(200);
    expect(await bodyOf(response)).toEqual({ organizacoes: 1, examinadas: 1, devolvidas: 1, falhas: 0 });

    expect(trail.map((e) => `${e.tipo}:${e.nome}`)).toEqual([
      "update:conversations",
      "rpc:fn_conversation_assign",
      "rpc:fn_request_channel_routing",
    ]);


    const brand = database.conversations?.[0]?.metadata as Record<string, unknown> | undefined;
    expect(brand?.[CHAVE_DA_DEVOLUCAO_AO_RODIZIO]).toMatchObject({ devolucoes: 1 });
    const exclusions = (brand?.[CHAVE_DA_DEVOLUCAO_AO_RODIZIO] as { exclusoes: unknown[] }).exclusoes;
    expect(exclusions).toEqual([{ user_id: PERSON, ate: expect.any(String) }]);



    const release = rpcs.find((r) => r.fn === "fn_conversation_assign");
    expect(release?.args).toMatchObject({
      p_organization_id: ORG,
      p_conversation_id: CONVERSATION,
      p_to_user_id: null,
      p_reason: "release",
      p_expected_assignee: PERSON,
      p_enforce_expected: true,
    });


    expect(auditar).toHaveBeenCalledTimes(2);
    const returnValue = auditar.mock.calls.find(
      (c) => (c[0] as { action?: string }).action === "conversation.returned_to_routing_queue",
    );
    expect(returnValue?.[0]).toMatchObject({
      resourceType: "conversation",
      resourceId: CONVERSATION,
      bypassedRls: true,
      metadata: { user_id: PERSON, apos_minutos: 60, devolucoes: 1 },
    });
    const round = auditar.mock.calls.find(
      (c) => (c[0] as { action?: string }).action === "conversation.routing_return_run",
    );
    expect(round?.[0]).toMatchObject({ metadata: { devolvidas: 1, falhas: 0 } });
  });

  it("human response AFTER delivery cancels the return (and BEFORE does not)", async () => {
    database.messages = [message(30)];
    const response = await call();
    expect(await bodyOf(response)).toEqual({ organizacoes: 1, examinadas: 1, devolvidas: 0, falhas: 0 });
    expect(queries.messages).toBe(1);
    expect(trail).toEqual([]);
    expect(auditar).not.toHaveBeenCalled();


    trail = [];
    database.messages = [message(120)];
    expect(await bodyOf(await call())).toMatchObject({ devolvidas: 1, falhas: 0 });
    expect(trail.map((e) => `${e.tipo}:${e.nome}`)).toEqual([
      "update:conversations",
      "rpc:fn_conversation_assign",
      "rpc:fn_request_channel_routing",
    ]);
  });

  it("release in race (0 lines) does not leave a mark or ask for rotation", async () => {
    responses.fn_conversation_assign = () => ({ data: [], error: null });
    const response = await call();
    expect(await bodyOf(response)).toEqual({ organizacoes: 1, examinadas: 1, devolvidas: 0, falhas: 0 });


    expect(trail.map((e) => `${e.tipo}:${e.nome}`)).toEqual([
      "update:conversations",
      "rpc:fn_conversation_assign",
      "update:conversations",
    ]);
    expect(trail[0]?.valores?.metadata).toMatchObject({
      [CHAVE_DA_DEVOLUCAO_AO_RODIZIO]: { devolucoes: 1 },
    });
    expect(trail[2]?.valores?.metadata).toEqual({});

    expect(rpcs.some((r) => r.fn === "fn_request_channel_routing")).toBe(false);
    expect(database.conversations?.[0]?.metadata).toEqual({});
    expect(auditar).not.toHaveBeenCalled();
    expect(errorOfLog).not.toHaveBeenCalled();
  });

  it("release with bank account error, audits the round and cancels the brand", async () => {
    responses.fn_conversation_assign = () => ({ data: null, error: { message: "deadlock detected" } });
    const response = await call();
    expect(await bodyOf(response)).toMatchObject({ devolvidas: 0, falhas: 1 });
    expect(database.conversations?.[0]?.metadata).toEqual({});
    expect(rpcs.some((r) => r.fn === "fn_request_channel_routing")).toBe(false);
    expect(auditar).toHaveBeenCalledTimes(1);
    expect(auditar.mock.calls[0]?.[0]).toMatchObject({
      action: "conversation.routing_return_run",
      metadata: { falhas: 1 },
    });
    expect(errorOfLog.mock.calls[0]?.[1]).toMatchObject({ erro: "release_failed", detalhe: "deadlock detected" });
  });

  it("empty scan does not audit (empty scan is not mutation)", async () => {
    database.conversations = [];
    const response = await call();
    expect(response.status).toBe(200);
    expect(await bodyOf(response)).toEqual({ organizacoes: 1, examinadas: 0, devolvidas: 0, falhas: 0 });
    expect(auditar).not.toHaveBeenCalled();
    expect(trail).toEqual([]);
  });

  it("organization without the deadline: doesn’t even read the conversations", async () => {
    database.organizations = [{ id: ORG, settings: { routing: {} } }];
    const response = await call();
    expect(await bodyOf(response)).toMatchObject({ organizacoes: 0 });
    expect(queries.conversations).toBeUndefined();
    expect(trail).toEqual([]);
  });

  it("delivery older than 3 hours is not returned — and messages are not checked", async () => {
    database.conversation_assignment_events = [eventOfDelivery(200)];
    database.messages = [];
    const response = await call();
    expect(await bodyOf(response)).toEqual({ organizacoes: 1, examinadas: 1, devolvidas: 0, falhas: 0 });
    expect(queries.messages).toBeUndefined();
    expect(trail).toEqual([]);
    expect(auditar).not.toHaveBeenCalled();
  });

  it("the 'unrecorded tag' tag does not release the owner: it fails, and the release is not even called", async () => {
    errorOfUpdate.conversations = "permission denied for table conversations";
    const response = await call();
    expect(await bodyOf(response)).toMatchObject({ devolvidas: 0, falhas: 1 });
    expect(rpcs.some((r) => r.fn === "fn_conversation_assign")).toBe(false);
    expect(errorOfLog.mock.calls[0]?.[1]).toMatchObject({ erro: "marca_nao_gravada" });
  });
});

describe("the worker respects the 24-hour exclusion when deciding the rotation", () => {
  const NOW = Date.now();
  const candidate = (userId: string) => ({ userId, currentLoad: 0, lastAssignedAt: null, scheduleSnapshot: {} });

  beforeEach(() => {
    database.organizations = [{ id: ORG, settings: { routing: { mode: "round_robin" } } }];
    database.contacts = [{ id: CONTACT, organization_id: ORG, is_personal: false }];
    database.event_log = [
      {
        id: EVENT,
        organization_id: ORG,
        event_type: "conversation.routing_requested",
        status: "pending",
        payload: { organization_id: ORG, conversation_id: CONVERSATION },
        metadata: {},
        consumed_by: [],
        attempts: 0,
        next_attempt_at: null,
        created_at: min(1),
        updated_at: min(1),
      },
    ];
    eligible.mockResolvedValue([candidate(PERSON), candidate(PERSON_B)]);
    decide.mockReturnValue({ kind: "assign", userId: PERSON_B });
  });

  const excludedUntil24H = (userId: string) => ({
    [CHAVE_DA_DEVOLUCAO_AO_RODIZIO]: {
      devolucoes: 1,
      exclusoes: [{ user_id: userId, ate: new Date(NOW + 60 * 60_000).toISOString() }],
      ultima_devolucao_em: min(5),
    },
  });

  it("decideRouting receives the FILTERED list — and the conversation does not return to the person who returned it", async () => {
    database.conversations = [
      conversation({
        assigned_to_user_id: null,
        status: "open",
        contact_id: CONTACT,
        channel_session_id: CHANNEL,
        metadata: excludedUntil24H(PERSON),
      }),
    ];


    const summary = await runRoutingWorker({ now: new Date(NOW) });
    expect(summary.errors).toEqual([]);
    expect(summary.batch_size).toBe(1);

    const entry = decide.mock.calls[0]?.[0] as { eligibles: Array<{ userId: string }> };
    expect(entry.eligibles.map((c) => c.userId)).toEqual([PERSON_B]);
    const claim = rpcs.find((r) => r.fn === "fn_channel_routing_claim");
    expect(claim?.args.p_user).toBe(PERSON_B);
  });

  it("positive control: without the mark, the two eligible ones arrive at decideRouting", async () => {
    database.conversations = [
      conversation({
        assigned_to_user_id: null,
        status: "open",
        contact_id: CONTACT,
        channel_session_id: CHANNEL,
        metadata: {},
      }),
    ];
    await runRoutingWorker({ now: new Date(NOW) });

    const entry = decide.mock.calls[0]?.[0] as { eligibles: Array<{ userId: string }> };
    expect(entry.eligibles.map((c) => c.userId)).toEqual([PERSON, PERSON_B]);
  });

  it("WON exclusion does not filter anyone: the rotation considers the person again", async () => {
    database.conversations = [
      conversation({
        assigned_to_user_id: null,
        status: "open",
        contact_id: CONTACT,
        channel_session_id: CHANNEL,
        metadata: {
          [CHAVE_DA_DEVOLUCAO_AO_RODIZIO]: {
            devolucoes: 1,
            exclusoes: [{ user_id: PERSON, ate: new Date(NOW - 60_000).toISOString() }],
          },
        },
      }),
    ];
    await runRoutingWorker({ now: new Date(NOW) });

    const entry = decide.mock.calls[0]?.[0] as { eligibles: Array<{ userId: string }> };
    expect(entry.eligibles.map((c) => c.userId)).toEqual([PERSON, PERSON_B]);
  });
});
