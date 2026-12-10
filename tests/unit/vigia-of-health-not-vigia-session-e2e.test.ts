import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { GET } from "@/app/api/v1/cron/channel-health/route";
import { listDisconnectedConnections } from "@/lib/channels/health";
import { E2E_SESSION_NAMES } from "@/lib/channels/sessions-e2e";

const double = vi.hoisted(() => {
  type Row = Record<string, unknown>;
  type Result = { data: Row[]; error: null };

  const state = {
    linhas: [] as Row[],
    ops: [] as { tabela: string; op: string; payload?: unknown }[],

    perguntas: [] as string[],
  };

  function projetar(columns: string, rows: Row[]): Row[] {
    const keys = columns
      .split(",")
      .map((c) => c.trim())
      .filter(Boolean);
    return rows.map((l) => Object.fromEntries(keys.map((k) => [k, l[k]])));
  }

  interface Chain {
    select(columns?: string): Chain;
    eq(column: string, value: unknown): Chain;
    is(column: string, value: unknown): Chain;
    in(column: string, values: readonly unknown[]): Chain;
    limit(n: number): Chain;
    insert(payload?: unknown): Chain;
    update(payload?: unknown): Chain;
    upsert(payload?: unknown): Chain;
    maybeSingle(): Promise<{ data: unknown; error: null }>;
    then<T = Result>(
      cumprido?: (value: Result) => T | PromiseLike<T>,
      refused?: (reason: unknown) => T | PromiseLike<T>,
    ): Promise<T>;
  }

  const admin = {
    from(table: string) {
      let columns = "*";
      const chain: Chain = {
        select(c?: string) {
          if (c) columns = c;
          return chain;
        },
        eq: () => chain,
        is: () => chain,
        in: () => chain,
        limit: () => chain,
        insert(payload?: unknown) {
          state.ops.push({ tabela: table, op: "insert", payload });
          return chain;
        },
        update(payload?: unknown) {
          state.ops.push({ tabela: table, op: "update", payload });
          return chain;
        },
        upsert(payload?: unknown) {
          state.ops.push({ tabela: table, op: "upsert", payload });
          return chain;
        },
        maybeSingle: async () => ({ data: null, error: null }),
        then(cumprido, refused) {
          const data: Result = {
            data: table === "channel_sessions" ? projetar(columns, state.linhas) : [],
            error: null,
          };
          return Promise.resolve(data).then(cumprido, refused);
        },
      };
      return chain;
    },
  };

  return { estado: state, admin };
});

vi.mock("@/lib/env", () => ({
  env: { INTERNAL_CRON_SECRET: "segredo-do-vigia", INTERNAL_SECRET: "segredo-interno" },
}));

vi.mock("@/lib/logger", () => ({ logger: { error: () => undefined, warn: () => undefined } }));

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => double.admin }));



vi.mock("@/lib/channels", () => ({
  CHANNEL_SESSION_REF_COLUMNS: "provider, waha_session_name, meta_phone_number_id, zernio_account_id",
  DEFAULT_CHANNEL_PROVIDER: "waha",
  isKnownNonMessagingChannel: () => false,
  resolveSessionRef: (s: {
    waha_session_name?: string | null;
    meta_phone_number_id?: string | null;
    zernio_account_id?: string | null;
  }) => s.waha_session_name ?? s.meta_phone_number_id ?? s.zernio_account_id ?? null,
  getAdapter: () => ({
    checkHealth: async ({ sessionRef }: { organizationId: string; sessionRef: string }) => {
      double.estado.perguntas.push(sessionRef);


      const status = sessionRef === E2E_SESSION_NAMES[2] ? "STOPPED" : "WORKING";
      return { reachable: true, status, detail: null };
    },
  }),
}));

const SESSION_OF_SEED: Row = {
  id: "sess-e2e",
  organization_id: "org-1",
  status: "STOPPED",
  display_name: "Número Conectado E2E",
  phone_number: null,
  archived_at: null,
  provider: "waha",
  waha_session_name: E2E_SESSION_NAMES[2],
  meta_phone_number_id: null,
  zernio_account_id: null,
};

const SESSION_REAL: Row = {
  id: "sess-real",
  organization_id: "org-1",

  status: "STOPPED",
  display_name: "Comercial",
  phone_number: "+5511999990001",
  archived_at: null,
  provider: "waha",
  waha_session_name: "org_12345678_comercial",
  meta_phone_number_id: null,
  zernio_account_id: null,
};

type Row = Record<string, unknown>;

function request(): NextRequest {
  return new NextRequest("http://localhost/api/v1/cron/channel-health", {
    headers: { authorization: "Bearer segredo-do-vigia" },
  });
}

beforeEach(() => {
  double.estado.linhas = [SESSION_OF_SEED, SESSION_REAL];
  double.estado.ops = [];
  double.estado.perguntas = [];
});

describe("health watchman ignores seed session (#1032)", () => {
  it("cron doesn't ask about the health of the seed — and continues to ask about the real connection", async () => {
    const response = await GET(request());
    const body = (await response.json()) as {
      data: { sessoes: number; verificadas: number; ignoradas: number };
    };


    expect(double.estado.perguntas).toEqual([SESSION_REAL.waha_session_name]);
    expect(body.data.verificadas).toBe(1);
    expect(body.data.ignoradas).toBe(1);



    const notices = double.estado.ops.filter((o) => o.tabela === "agent_inbox_items");
    expect(notices).toEqual([]);
  });

  it("the top track does not announce the seed — and continues announcing the dropped real connection", async () => {
    const connections = await listDisconnectedConnections(double.admin as never, "org-1");

    expect(connections).toEqual([
      { id: "sess-real", apelido: "Comercial", status: "STOPPED" },
    ]);
  });
});
