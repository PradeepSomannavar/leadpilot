import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const SECRET = "segredo-do-cron";
const ORG = "22222222-2222-4222-8222-222222222222";
const SESSION = "33333333-3333-4333-8333-333333333333";
const EXPIRED = "44444444-4444-4444-8444-444444444444";
const RECENT = "55555555-5555-4555-8555-555555555555";

const min = (n: number) => new Date(Date.now() - n * 60_000).toISOString();

const returnValue = vi.fn();
const auditar = vi.fn();
const errorOfLog = vi.fn();
let hitsToDatabase = 0;

interface Database {
  organizations: Array<{ id: string; settings: unknown }>;
  conversations: Array<Record<string, unknown>>;
  ai_agents: Array<Record<string, unknown>>;
  ai_routers: Array<Record<string, unknown>>;
}
let database: Database;


interface Filter {
  metodo: "not" | "is" | "in" | "eq";
  args: unknown[];
}
let filtersByTable: Record<string, Filter[]>;


const SQL_NULL = Symbol("SQL NULL");
const isSqlNull = (v: unknown): boolean => v === SQL_NULL;

function browseJsonb(column: string, row: Record<string, unknown>): unknown {
  const parts = column.split(/(->>|->)/);
  let current: unknown = row[parts[0] ?? ""];
  if (current === undefined) return SQL_NULL;
  for (let i = 1; i < parts.length; i += 2) {
    const seta = parts[i];
    const key = parts[i + 1] ?? "";
    if (current === null || typeof current !== "object") return SQL_NULL;
    const next = (current as Record<string, unknown>)[key];
    if (next === undefined) return SQL_NULL;
    if (seta === "->>") {
      if (i + 2 < parts.length) throw new Error(`caminho jsonb inválido: ${column}`);
      return next === null
        ? SQL_NULL
        : typeof next === "string"
          ? next
          : JSON.stringify(next);
    }
    current = next;
  }
  return current;
}

function passes(f: Filter, row: Record<string, unknown>): boolean {
  const [column, a, b] = f.args as [string, unknown, unknown];
  switch (f.metodo) {
    case "not":
      if (a !== "is" || b !== null) throw new Error(`not(${String(a)}) não modelado`);
      return !isSqlNull(browseJsonb(column, row));
    case "is":
      if (a !== null) throw new Error(`is(${String(a)}) não modelado`);
      return isSqlNull(browseJsonb(column, row));
    case "eq":
      return browseJsonb(column, row) === a;
    case "in":
      return (a as unknown[]).includes(browseJsonb(column, row));
  }
}

function apply(
  filters: readonly Filter[],
  rows: ReadonlyArray<Record<string, unknown>>,
): Array<Record<string, unknown>> {
  return rows.filter((row) => filters.every((f) => passes(f, row)));
}


vi.mock("@/lib/env", () => ({ env: { INTERNAL_CRON_SECRET: "segredo-do-cron", INTERNAL_SECRET: "" } }));
vi.mock("@/lib/audit", () => ({ audit: (...a: unknown[]) => auditar(...a) }));
vi.mock("@/lib/logger", () => ({
  logger: { error: (...a: unknown[]) => errorOfLog(...a), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));
vi.mock("@/lib/escalacao/retomada", () => ({
  devolverAtendimentoAoAgente: (...a: unknown[]) => returnValue(...a),
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: keyof Database) => {
      hitsToDatabase++;
      const filters: Filter[] = [];
      filtersByTable[table] = filters;
      const record =
        (metodo: Filter["metodo"]) =>
        (...args: unknown[]) => {
          filters.push({ metodo, args });
          return chain;
        };
      const resolve = () =>
        Promise.resolve({
          data:
            table === "organizations"
              ? apply(filters, database.organizations)
              : table === "conversations"
                ?

                  apply(filters, database.conversations)
                : database[table],
          error: null,
        });
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const chain: any = {
        select: () => chain,
        not: record("not"),
        in: record("in"),
        is: record("is"),
        eq: record("eq"),
        or: () => chain,
        limit: () => resolve(),
        then: (response: (v: unknown) => unknown) => resolve().then(response),
      };
      return chain;
    },
  }),
}));

import { GET } from "@/app/api/v1/cron/handoff-devolucao/route";
import { lerPrazoDeDevolucaoMinutos } from "@/lib/escalacao/devolucao-automatica";

function call(secret = SECRET): Promise<Response> {
  return GET(
    new NextRequest("http://local/api/v1/cron/handoff-devolucao", {
      headers: secret ? { authorization: `Bearer ${secret}` } : {},
    }),
  );
}

function conversation(id: string, minutesStopped: number): Record<string, unknown> {
  return {
    id,
    organization_id: ORG,
    channel_session_id: SESSION,
    status: "pending",
    assignee_kind: "user",
    assigned_to_user_id: null,
    assigned_at: null,
    bot_silenced_until: "infinity",
    last_handoff_at: min(minutesStopped),
    last_outbound_at: null,
    status_changed_at: min(minutesStopped),
    is_group: false,
  };
}

beforeEach(() => {
  returnValue.mockReset();
  auditar.mockReset();
  errorOfLog.mockReset();
  hitsToDatabase = 0;
  filtersByTable = {};
  returnValue.mockResolvedValue({ ok: true, conversationId: EXPIRED, jaEstavaComOAgente: false });
  database = {
    organizations: [{ id: ORG, settings: { routing: { handoff_return_after_minutes: 60 } } }],
    conversations: [conversation(EXPIRED, 61), conversation(RECENT, 20)],
    ai_agents: [
      {
        organization_id: ORG,
        published_version_id: "v",
        ai_agent_versions: { channel_session_id: SESSION, status: "published" },
      },
    ],
    ai_routers: [],
  };
});

describe("GET /api/v1/cron/handoff-devolucao", () => {
  it("without the secret: 403, and the bank isn't even open", async () => {
    const response = await call("");
    expect(response.status).toBe(403);
    expect(hitsToDatabase).toBe(0);
    expect(returnValue).not.toHaveBeenCalled();
  });

  it("returns ONLY the winning one, through the shared function, with automatic origin — and audits the round", async () => {
    const response = await call();
    expect(response.status).toBe(200);
    const body = (await response.json()) as { data: Record<string, number> };
    expect(body.data).toEqual({ organizacoes: 1, examinadas: 2, devolvidas: 1, falhas: 0 });

    expect(returnValue).toHaveBeenCalledTimes(1);
    const [deps, input] = returnValue.mock.calls[0] as [Record<string, unknown>, Record<string, unknown>];
    expect(deps.organizationId).toBe(ORG);
    expect(deps.actor).toEqual({ type: "webhook_source", id: "cron:handoff-devolucao" });
    expect(input).toEqual({ conversationId: EXPIRED, origem: { automatica: { minutos: 60 } } });

    expect(auditar).toHaveBeenCalledTimes(1);
    expect(auditar.mock.calls[0]?.[0]).toMatchObject({
      action: "conversation.handoff_auto_return_run",
      metadata: { devolvidas: 1 },
    });
  });

  it("I4: WhatsApp group with human, expired, NOT returned to automatic", async () => {
    const GROUP_WON = "cccccccc-0000-4000-8000-0000000000a1";
    database.conversations = [{ ...conversation(GROUP_WON, 600), is_group: true }];
    const response = await call();
    expect(response.status).toBe(200);
    expect(filtersByTable.conversations).toContainEqual({ metodo: "eq", args: ["is_group", false] });
    expect(returnValue).not.toHaveBeenCalled();
    const body = (await response.json()) as { data: Record<string, number> };
    expect(body.data.examinadas).toBe(0);
  });

  it("nothing overdue: no returns and no audit line", async () => {
    database.conversations = [conversation(RECENT, 20)];
    const response = await call();
    expect(response.status).toBe(200);
    expect(returnValue).not.toHaveBeenCalled();
    expect(auditar).not.toHaveBeenCalled();
  });

  it("period of 5,000 minutes (more than three days): the conversation stopped for 5 days is returned", async () => {
    database.organizations = [{ id: ORG, settings: { routing: { handoff_return_after_minutes: 5000 } } }];
    database.conversations = [conversation(EXPIRED, 5 * 24 * 60)];

    const response = await call();
    expect(response.status).toBe(200);
    const body = (await response.json()) as { data: Record<string, number> };
    expect(body.data).toMatchObject({ organizacoes: 1, devolvidas: 1, falhas: 0 });

    expect(returnValue).toHaveBeenCalledTimes(1);
    expect(returnValue.mock.calls[0]?.[1]).toEqual({
      conversationId: EXPIRED,
      origem: { automatica: { minutos: 5000 } },
    });
    expect(auditar).toHaveBeenCalledTimes(1);
  });

  it("organization without deadline: doesn't even read conversations (usual IA-06)", async () => {
    database.organizations = [{ id: ORG, settings: { routing: {} } }];
    const response = await call();
    expect(response.status).toBe(200);
    expect(((await response.json()) as { data: Record<string, number> }).data.organizacoes).toBe(0);
    expect(returnValue).not.toHaveBeenCalled();
    expect(auditar).not.toHaveBeenCalled();
  });

  it("session without published agent or router: the loser goes to the person", async () => {
    database.ai_agents = [];
    await call();
    expect(returnValue).not.toHaveBeenCalled();
  });

  it("pure race (conflict without details) is not a failure: the person took charge and won", async () => {
    returnValue.mockResolvedValue({ ok: false, erro: "assignment_conflict" });
    const body = (await (await call()).json()) as { data: Record<string, number> };
    expect(body.data).toMatchObject({ devolvidas: 0, falhas: 0 });
    expect(auditar).not.toHaveBeenCalled();
    expect(errorOfLog).not.toHaveBeenCalled();
  });

  it("conflict WITH detail is a bank defect, not race: counts as failure, log and audit", async () => {
    returnValue.mockResolvedValue({
      ok: false,
      erro: "assignment_conflict",
      detalhe: "deadlock detected",
    });
    const body = (await (await call()).json()) as { data: Record<string, number> };
    expect(body.data).toMatchObject({ devolvidas: 0, falhas: 1 });


    expect(auditar).toHaveBeenCalledTimes(1);
    expect(auditar.mock.calls[0]?.[0]).toMatchObject({
      action: "conversation.handoff_auto_return_run",
      metadata: { falhas: 1 },
    });
    expect(errorOfLog).toHaveBeenCalledTimes(1);
    expect(errorOfLog.mock.calls[0]?.[1]).toMatchObject({
      conversation_id: EXPIRED,
      erro: "assignment_conflict",
      detalhe: "deadlock detected",
    });
  });

  it("'always human service' contact is an expected refusal: it is not a failure, it does not log an error, it does not audit", async () => {
    returnValue.mockResolvedValue({ ok: false, erro: "contato_sempre_humano" });
    const body = (await (await call()).json()) as { data: Record<string, number> };
    expect(returnValue).toHaveBeenCalledTimes(1);
    expect(body.data).toMatchObject({ devolvidas: 0, falhas: 0 });
    expect(auditar).not.toHaveBeenCalled();
    expect(errorOfLog).not.toHaveBeenCalled();
  });
});

describe("the predicate that chooses organizations", () => {
  let filterOfOrganizations: Filter[];

  beforeEach(async () => {
    await call();
    filterOfOrganizations = filtersByTable.organizations ?? [];
  });

  const survive = (settings: unknown): boolean =>
    apply(filterOfOrganizations, [{ id: ORG, settings }]).length === 1;

  const ACCEPTED_BY_READER: Array<{ nome: string; settings: unknown }> = [
    { nome: "prazo no piso da faixa", settings: { routing: { handoff_return_after_minutes: 5 } } },
    { nome: "prazo no meio da faixa", settings: { routing: { handoff_return_after_minutes: 60 } } },
    { nome: "prazo valendo 24 horas", settings: { routing: { handoff_return_after_minutes: 1440 } } },
    {
      nome: "prazo livre, acima das 24 horas do teto antigo",
      settings: { routing: { handoff_return_after_minutes: 5000 } },
    },
    {
      nome: "prazo no teto novo, 30 dias",
      settings: { routing: { handoff_return_after_minutes: 30 * 24 * 60 } },
    },
    {
      nome: "prazo ao lado de outras chaves de routing",
      settings: { routing: { handoff_return_after_minutes: 30, modo: "round_robin" }, branding: {} },
    },
  ];

  it("positive control: the predicate exists and in fact CUT line", () => {
    expect(filterOfOrganizations.length).toBeGreaterThan(0);
    expect(survive({ routing: {} })).toBe(false);
    expect(survive({})).toBe(false);
    expect(survive(null)).toBe(false);
  });

  it.each(ACCEPTED_BY_READER)(
    "does not cut the good line: $name",
    ({ settings }: { settings: unknown }) => {

      expect(lerPrazoDeDevolucaoMinutos(settings)).not.toBeNull();


      expect(survive(settings)).toBe(true);
    },
  );

  it("the deadline recorded as explicit null reaches the reader (it is `->`, not `->>`)", () => {
    const settings = { routing: { handoff_return_after_minutes: null } };
    expect(survive(settings)).toBe(true);
    expect(lerPrazoDeDevolucaoMinutos(settings)).toBeNull();
  });

  it("the division of labor is this: the bank cuts the absence, the memory cuts the track", () => {
    const short = { routing: { handoff_return_after_minutes: 2 } };
    expect(survive(short)).toBe(true);
    expect(lerPrazoDeDevolucaoMinutos(short)).toBeNull();
  });
});
