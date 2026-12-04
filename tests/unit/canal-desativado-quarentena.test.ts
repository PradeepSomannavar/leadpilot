import { beforeAll, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { canalDesativado, idsDosCanaisDesativados } from "@/lib/channels/desativado";
import type * as InboundTurnModule from "@/lib/agent-engine/agent/inbound-turn";
import type { JobRow } from "@/lib/agent-engine/queue/queue";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));

describe("channelDisabled — only the boolean true turns it off", () => {
  it.each([
    [{ disabled: true }, true],
    [{ disabled: false }, false],
    [{}, false],
    [{ disabled: "true" }, false],
    [{ disabled: 1 }, false],
    [null, false],
    [undefined, false],
    ["lixo", false],
  ])("metadata %j → %s", (metadata, expected) => {
    expect(canalDesativado(metadata)).toBe(expected);
  });
});

describe("idsDosCanaisDesativados — the inbox quarantine list", () => {
  it("returns only the ids (the route filters by the ->> operator)", async () => {
    let filterVisa: unknown[] = [];
    const db = {
      from: () => {
        const chain: Record<string, () => unknown> = {};
        chain.select = () => chain;
        chain.eq = () => chain;
        chain.filter = ((col: string, op: string, val: unknown) => {
          filterVisa = [col, op, val];
          return Promise.resolve({ data: [{ id: "canal-off" }], error: null });
        }) as unknown as () => unknown;
        return chain;
      },
    } as never;
    const ids = await idsDosCanaisDesativados(db, "org-1");
    expect(filterVisa).toEqual(["metadata->>disabled", "eq", "true"]);
    expect(ids).toEqual(["canal-off"]);
  });

  it("reading error turns into an empty list (the inbox decides; AI and sending are blocked on their own)", async () => {
    const db = {
      from: () => ({
        select: () => ({ eq: () => ({ filter: async () => ({ data: null, error: { message: "x" } }) }) }),
      }),
    } as never;
    await expect(idsDosCanaisDesativados(db, "org-1")).resolves.toEqual([]);
  });

  it("client without .filter (narrow double) doesn't drop the list", async () => {
    const db = { from: () => ({ select: () => ({ eq: () => ({}) }) }) } as never;
    await expect(idsDosCanaisDesativados(db, "org-1")).resolves.toEqual([]);
  });
});

const runAgentTurn = vi.fn(async () => undefined);
vi.mock("@/lib/agent-engine/agent/inbound-turn", async (original) => {
  const real = await original<typeof InboundTurnModule>();
  return { ...real, runAgentTurn };
});

const ORG = "org-1";
const LEAD = "lead-1";
const CONVERSATION = "conversa-1";
const CHANNEL = "canal-1";
const boundary = { organization_id: ORG, contact_id: LEAD, conversation_id: CONVERSATION, service_revision: 1, demanda_id: null, demanda_revision: null };

function job(over: Partial<JobRow> = {}): JobRow {
  return {
    id: "job-1", organization_id: ORG, contact_id: LEAD, kind: "followup_turn",
    source_event_id: null, payload: { service_boundary: boundary }, status: "running",
    priority: 0, run_after: new Date(), attempts: 1, max_attempts: 3, last_error: null,
    locked_by: "w1", locked_at: new Date(), created_at: new Date(), ...over,
  } as JobRow;
}

function poolWithChannel(desativado: boolean) {
  const query = vi.fn(async (sql: string): Promise<{ rows: Array<Record<string, unknown>> }> => {
    if (sql.includes("d.fechada_em::text")) return { rows: [{ ...boundary, status: "open", demanda_fechada_em: null }] };
    return {
      rows: [{
        channel_session_id: CHANNEL, archived_at: null,
        canal_desativado: desativado ? "true" : null,
      }],
    };
  });
  return { pool: { query } as never, query };
}

let createHandler: typeof import("@/lib/agent-engine/agent/followup-turn").createFollowupTurnHandler;
beforeAll(async () => {
  ({ createFollowupTurnHandler: createHandler } = await import("@/lib/agent-engine/agent/followup-turn"));
}, 60_000);

describe("followup_turn — deactivated channel does not pay for the turn", () => {
  it("deactivated channel consumes the job WITHOUT ERROR and never runs the shift", async () => {
    const { pool } = poolWithChannel(true);
    const handler = createHandler({} as never);
    await expect(handler(job(), pool, { workerId: "w1" })).resolves.toBeUndefined();
    expect(runAgentTurn).not.toHaveBeenCalled();
  });

  it("connected channel passes the guard (the rest of the way is for other tests)", async () => {
    const { pool, query } = poolWithChannel(false);
    const handler = createHandler({} as never);


    const error = await handler(job(), pool, { workerId: "w1" }).then(
      () => new Error("era para recusar à frente"),
      (e: unknown) => e,
    );
    expect(String((error as Error)?.message ?? error)).not.toMatch(/canal (desativado|arquivado)/);
    const usos = query.mock.calls.map((c) => String(c[0]));
    expect(usos.some((s) => s.includes("canal_desativado"))).toBe(true);
  });
});

describe("PATCH /api/v1/channel-sessions/[id]/disabled — o toggle", () => {
  const CHANNEL_ID = "44444444-4444-4444-8444-444444444444";
  const ORG_ID = "11111111-1111-4111-8111-111111111111";
  const ctx = () => ({ params: Promise.resolve({ id: CHANNEL_ID }) });
  const reqWith = (body: unknown) =>
    new NextRequest(`http://localhost/api/v1/channel-sessions/${CHANNEL_ID}/disabled`, {
      method: "PATCH",
      body: typeof body === "string" ? body : JSON.stringify(body),
    });

  let rpcCalls: Array<{ nome: string; args: Record<string, unknown> }>;
  let auditLocal: Array<Record<string, unknown>>;

  async function mocks(rpcReturn: { data: unknown; error: null } = { data: 1, error: null }) {
    const { requireRole } = await import("@/lib/auth/require-role");
    const { requireSupportWrite } = await import("@/lib/impersonate/support");
    const { createAdminClient } = await import("@/lib/supabase/admin");
    const { audit } = await import("@/lib/audit");
    vi.mocked(requireSupportWrite).mockResolvedValue(undefined as never);
    vi.mocked(requireRole).mockResolvedValue({
      ok: true,
      user: { id: "user-1" },
      org: { orgId: ORG_ID },
    } as never);
    rpcCalls = [];
    vi.mocked(createAdminClient).mockReturnValue({
      from: () => ({
        select: () => ({ eq: () => ({ eq: () => ({ is: () => ({ maybeSingle: async () => ({ data: { metadata: {} }, error: null }) }) }) }) }),
      }),
      rpc: vi.fn(async (name: string, args: Record<string, unknown>) => {
        rpcCalls.push({ nome: name, args });
        return rpcReturn;
      }),
    } as never);
    auditLocal = [];
    vi.mocked(audit).mockImplementation(async (a: unknown) => {
      auditLocal.push(a as Record<string, unknown>);
      return undefined;
    });
  }

  it("id outside uuid → 422 without touching the database", async () => {
    await mocks();
    const { PATCH } = await import("@/app/api/v1/channel-sessions/[id]/disabled/route");
    const res = await PATCH(
      new NextRequest("http://localhost/api/v1/channel-sessions/nao-uuid/disabled", { method: "PATCH", body: "{}" }),
      { params: Promise.resolve({ id: "nao-uuid" }) },
    );
    expect(res.status).toBe(422);
    expect(rpcCalls).toEqual([]);
  });

  it("body without boolean → 422 (string 'true' does not turn on)", async () => {
    await mocks();
    const { PATCH } = await import("@/app/api/v1/channel-sessions/[id]/disabled/route");
    for (const body of ['"true"', "1", "{}", "null"]) {
      const res = await PATCH(reqWith(body), ctx());
      expect(res.status).toBe(422);
    }
    expect(rpcCalls).toEqual([]);
  });

  it("shutdown calls atomic RPC and audits channel.disabled", async () => {
    await mocks();
    const { PATCH } = await import("@/app/api/v1/channel-sessions/[id]/disabled/route");
    const res = await PATCH(reqWith({ disabled: true }), ctx());
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ data: { disabled: true } });
    expect(rpcCalls).toEqual([
      { nome: "fn_definir_canal_desativado", args: { p_org: ORG_ID, p_canal: CHANNEL_ID, p_desativado: true } },
    ]);
    expect(auditLocal.map((a) => a.action)).toEqual(["channel.disabled"]);
  });

  it("reconnect audita channel.enabled (trail says both ways)", async () => {
    await mocks();
    const { PATCH } = await import("@/app/api/v1/channel-sessions/[id]/disabled/route");
    const res = await PATCH(reqWith({ disabled: false }), ctx());
    expect(res.status).toBe(200);
    expect(auditLocal.map((a) => a.action)).toEqual(["channel.enabled"]);
  });

  it("RPC with 0 lines → 404 (channel from another org or archived)", async () => {
    await mocks({ data: 0, error: null });
    const { PATCH } = await import("@/app/api/v1/channel-sessions/[id]/disabled/route");
    const res = await PATCH(reqWith({ disabled: true }), ctx());
    expect(res.status).toBe(404);
    expect(auditLocal).toEqual([]);
  });

  it("GET reads the state (disabled and enabled)", async () => {
    await mocks();
    const { GET } = await import("@/app/api/v1/channel-sessions/[id]/disabled/route");
    const res = await GET(
      new NextRequest(`http://localhost/api/v1/channel-sessions/${CHANNEL_ID}/disabled`),
      ctx(),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ data: { disabled: false } });
  });
});

describe("inbox — conversation from deactivated channel does not list (quarantine)", () => {
  const CHANNEL_OFF = "66666666-6666-4666-8666-666666666666";
  const CHANNEL_ON = "77777777-7777-4777-8777-777777777777";

  function row(id: string, channel: string) {
    return {
      id, organization_id: "org-1", channel_session_id: channel, status: "open",
      comando_da_conversa: "aguardando", last_message_at: "2026-10-04T10:00:00Z",
      awaiting_since: "2026-10-04T10:00:00Z", last_inbound_at: "2026-10-04T10:00:00Z",
      created_at: "2026-10-04T09:00:00Z",
    };
  }

  function databaseFake(
    sessions: Array<{ id: string; metadata?: Record<string, unknown> }>,
    conversations: Array<Record<string, unknown>>,
  ) {

    const rowsSession = sessions.map((s) => ({ organization_id: "org-1", ...s }));
    const chain = (table: string) => {
      let rows: Array<Record<string, unknown>> =
        table === "conversations" ? [...conversations] : [...rowsSession];
      let ceiling = Number.POSITIVE_INFINITY;
      const self: Record<string, (...a: unknown[]) => unknown> = {
        select: () => self,
        eq: (col, val) => {
          rows = rows.filter((r) => (r as Record<string, unknown>)[col as string] === val);
          return self;
        },
        in: (col, vals) => {
          rows = rows.filter((r) => (vals as unknown[]).includes((r as Record<string, unknown>)[col as string]));
          return self;
        },
        filter: (col, op, val) => {
          if (col === "metadata->>disabled" && op === "eq") {
            rows = rows.filter(
              (r) => ((r as Record<string, unknown>).metadata as Record<string, unknown> | undefined)?.disabled === (val === "true"),
            );
          }
          return self;
        },
        not: (col, op, val) => {
          if (op === "in" && typeof val === "string") {
            const out = val.replace(/[()]/g, "").split(",").filter(Boolean);
            rows = rows.filter((r) => !out.includes(String((r as Record<string, unknown>)[col as string])));
          }
          return self;
        },
        order: () => self,
        limit: (n) => {
          ceiling = n as number;
          return self;
        },
        then: (...rest: unknown[]) =>
          (rest[0] as (v: unknown) => unknown)({ data: rows.slice(0, ceiling), error: null }),
      };
      return self;
    };
    return { from: (t: string) => chain(t) } as never;
  }

  const ctxList = { organization_id: "org-1", requestId: "req-1", actor: { type: "user", id: "u-1" } } as never;

  it("list excludes the conversation from the off channel and keeps the one on", async () => {
    const { listConversationsHandler } = await import("@/app/api/v1/conversations/_handler");
    const db = databaseFake(
      [{ id: CHANNEL_OFF, metadata: { disabled: true } }, { id: CHANNEL_ON, metadata: {} }],
      [row("conv-off", CHANNEL_OFF), row("conv-on", CHANNEL_ON)],
    );
    const r = await listConversationsHandler(db, ctxList, { limit: 50 } as never);
    expect(r.conversations.map((c: { id: string }) => c.id)).toEqual(["conv-on"]);
  });

  it("with no channel turned off, nothing is deleted (the cut does not eat the normal list)", async () => {
    const { listConversationsHandler } = await import("@/app/api/v1/conversations/_handler");
    const db = databaseFake(
      [{ id: CHANNEL_OFF, metadata: {} }, { id: CHANNEL_ON, metadata: {} }],
      [row("conv-off", CHANNEL_OFF), row("conv-on", CHANNEL_ON)],
    );
    const r = await listConversationsHandler(db, ctxList, { limit: 50 } as never);
    expect(r.conversations.map((c: { id: string }) => c.id).sort()).toEqual(["conv-off", "conv-on"]);
  });
});

describe("send — channel disabled refuses without touching the network", () => {
  const ORG = "11111111-1111-4111-8111-111111111111";
  const CONV = "22222222-2222-4222-8222-222222222222";
  const CONTACT = "33333333-3333-4333-8333-333333333333";
  const SESSION = "44444444-4444-4444-8444-444444444444";
  const USER = "55555555-5555-4555-8555-555555555555";

  function conversation(metadata: Record<string, unknown> | undefined) {
    return {
      id: CONV, organization_id: ORG, contact_id: CONTACT, channel_session_id: SESSION,
      is_group: false, group_chat_id: null, provider_conversation_id: null,
      contacts: { phone_number: "+595991733685", wa_identity: null, wa_lid: null, is_blocked: false },
      channel_sessions: {
        provider: "waha", waha_session_name: "default", status: "WORKING",
        ...(metadata === undefined ? {} : { metadata }),
      },
    };
  }

  const ctxSend = {
    organization_id: ORG, actor: { type: "user", id: USER }, requestId: "req-1",
  } as never;

  it("channel disabled → failed/channel_disabled and fetch never called", async () => {
    vi.stubEnv("WAHA_API_BASE_URL", "http://localhost:3030");
    vi.stubEnv("WAHA_API_KEY", "hash123");
    const fetchMock = vi.fn(async () => Response.json({ key: { id: "TEXT1" } }));
    vi.stubGlobal("fetch", fetchMock);
    try {
      const { criarDubleDoHandler: createDoubleOfHandler } = await import("@/tests/helpers/duble-do-handler");
      const { sendMessageHandler } = await import("@/app/api/v1/messages/_handler");
      const { supabase } = createDoubleOfHandler({
        conversation: conversation({ disabled: true }),
        templateRow: null,
        projetarConversa: true,
      });
      const msg = await sendMessageHandler(supabase as never, ctxSend, {
        conversation_id: CONV, type: "text", body: "oi",
      } as never);
      expect(msg.status).toBe("failed");
      expect(msg.error_code).toBe("channel_disabled");
      expect(fetchMock).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllEnvs();
      vi.unstubAllGlobals();
    }
  });

  it("channel on sends normal (the guard did not swallow the good path)", async () => {
    vi.stubEnv("WAHA_API_BASE_URL", "http://localhost:3030");
    vi.stubEnv("WAHA_API_KEY", "hash123");
    const fetchMock = vi.fn(async () => Response.json({ key: { id: "TEXT1" } }));
    vi.stubGlobal("fetch", fetchMock);
    try {
      const { criarDubleDoHandler: createDoubleOfHandler } = await import("@/tests/helpers/duble-do-handler");
      const { sendMessageHandler } = await import("@/app/api/v1/messages/_handler");
      const { supabase } = createDoubleOfHandler({
        conversation: conversation({}),
        templateRow: null,
        projetarConversa: true,
      });
      const msg = await sendMessageHandler(supabase as never, ctxSend, {
        conversation_id: CONV, type: "text", body: "oi",
      } as never);
      expect(msg.status).toBe("sent");
      expect(fetchMock).toHaveBeenCalled();
    } finally {
      vi.unstubAllEnvs();
      vi.unstubAllGlobals();
    }
  });
});
