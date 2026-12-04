import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const auditMock = vi.hoisted(() => vi.fn());
const adminCurrent = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/audit", () => ({ audit: auditMock }));
vi.mock("@/lib/auth/cron-auth", () => ({ authorizeCron: () => true }));
vi.mock("@/lib/cron/piso-ocioso", () => ({ recursoOcioso: async () => false }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => adminCurrent.client }));

import { GET, recoverStuckMessages } from "@/app/api/v1/cron/recover-stuck-messages/route";

interface Call {
  tabela: string;
  op: string;
  filtros: Record<string, unknown>;
  valores?: Record<string, unknown>;
}

const NOW = new Date("2026-11-03T12:00:00.000Z");
const ORG = "22222222-2222-4222-8222-222222222222";
const ORG_B = "55555555-5555-4555-8555-555555555555";
const TITULO = "Messages were left waiting and didn't go out";

const minutesBehind = (min: number) => new Date(NOW.getTime() - min * 60_000).toISOString();

function waiting(over: Record<string, unknown> = {}) {
  return {
    id: "11111111-1111-4111-8111-111111111111",
    organization_id: ORG,
    conversation_id: "33333333-3333-4333-8333-333333333333",
    created_at: minutesBehind(16),
    metadata: { queued_reason: "channel_session_not_working" },
    channel_sessions: { status: "WORKING" },
    ...over,
  };
}

function clientDouble(
  inQueue: Record<string, unknown>[],
  opts: { ultimoAviso?: { status: string; created_at: string } | null; erroNoAviso?: boolean } = {},
) {
  const calls: Call[] = [];
  const client = {
    rpc(fn: string, args: Record<string, unknown>) {
      calls.push({ tabela: `rpc:${fn}`, op: "rpc", filtros: {}, valores: args });
      return Promise.resolve({ error: null });
    },
    from(table: string) {
      const filters: Record<string, unknown> = {};
      let op = "select";
      let values: Record<string, unknown> | undefined;
      const chain: Record<string, unknown> = {
        select: () => chain,
        update(v: Record<string, unknown>) {
          op = "update";
          values = v;
          return chain;
        },
        insert(v: Record<string, unknown>) {
          calls.push({ tabela: table, op: "insert", filtros: {}, valores: v });
          return Promise.resolve({ data: null, error: null });
        },
        eq(col: string, val: unknown) {
          filters[`eq:${col}`] = val;
          return chain;
        },
        in(col: string, val: unknown) {
          filters[`in:${col}`] = val;
          return chain;
        },
        lt(col: string, val: unknown) {
          filters[`lt:${col}`] = val;
          return chain;
        },
        gte(col: string, val: unknown) {
          filters[`gte:${col}`] = val;
          return chain;
        },
        order(col: string, val: { ascending: boolean }) {
          filters[`order:${col}`] = val.ascending;
          return chain;
        },
        limit() {
          calls.push({ tabela: table, op, filtros: filters, valores: values });
          if (table === "messages" && filters["eq:status"] === "queued") {
            return Promise.resolve({ data: inQueue, error: null });
          }
          if (table === "agent_inbox_items") return chain;
          return Promise.resolve({ data: [], error: null });
        },
        maybeSingle() {
          if (opts.erroNoAviso) return Promise.resolve({ data: null, error: { message: "boom" } });
          return Promise.resolve({ data: opts.ultimoAviso ?? null, error: null });
        },
      };
      return chain;
    },
  };
  return { client, chamadas: calls };
}

const notices = (calls: Call[]) =>
  calls.filter((c) => c.tabela === "agent_inbox_items" && c.op === "insert");

beforeEach(() => auditMock.mockReset());

describe("the forgotten wait becomes a warning", () => {
  it("⭐ waited for the connection, it took 15 minutes and the connection came back: a critical warning at Central — even with nothing stuck in `sending`", async () => {
    const { client, chamadas: calls } = clientDouble([waiting()]);
    const r = await recoverStuckMessages(client as never, NOW, "req-1");

    expect(r.esperando).toBe(1);
    const [notice] = notices(calls);
    expect(notice?.valores).toMatchObject({
      organization_id: ORG,
      kind: "message_send_stuck",
      severity: "critical",
      title: TITULO,
      ref_kind: "conversation",
      ref_id: "33333333-3333-4333-8333-333333333333",
    });

    expect(calls.filter((c) => c.tabela === "messages" && c.op === "update")).toEqual([]);
  });

  it("the search: outbound `queued` between 15 min and 24 h, from youngest to oldest", async () => {
    const { client, chamadas: calls } = clientDouble([]);
    await recoverStuckMessages(client as never, NOW, "req-2");

    const search = calls.find((c) => c.tabela === "messages" && c.filtros["eq:status"] === "queued");
    expect(search?.filtros["eq:direction"]).toBe("outbound");
    expect(search?.filtros["lt:created_at"]).toBe(minutesBehind(15));
    expect(search?.filtros["gte:created_at"]).toBe(minutesBehind(24 * 60));
    expect(search?.filtros["order:created_at"]).toBe(false);
  });

  it("connection still down: waiting is right, and warning would repeat the outage alert", async () => {
    const { client, chamadas: calls } = clientDouble([waiting({ channel_sessions: { status: "STOPPED" } })]);
    const r = await recoverStuckMessages(client as never, NOW, "req-3");

    expect(r.esperando).toBe(0);
    expect(notices(calls)).toEqual([]);
  });

  it("the one that can have a scheduled attempt waits for the 5 requests: at 49 minutes it does not notify, at 50 it informs", async () => {
    const desacelerada = (min: number) =>
      waiting({ created_at: minutesBehind(min), metadata: { queued_reason: "canal_throttled" } });

    const early = clientDouble([desacelerada(49)]);
    expect((await recoverStuckMessages(early.client as never, NOW, "req-4")).esperando).toBe(0);
    expect(notices(early.chamadas)).toEqual([]);

    const expired = clientDouble([desacelerada(50)]);
    expect((await recoverStuckMessages(expired.client as never, NOW, "req-5")).esperando).toBe(1);
  });

  it("one notice per organization, with the count in the body and the fixed title", async () => {
    const three = [
      waiting({ id: "a1" }),
      waiting({ id: "a2" }),
      waiting({ id: "b1", organization_id: ORG_B }),
    ];
    const { client, chamadas: calls } = clientDouble(three);
    await recoverStuckMessages(client as never, NOW, "req-6");

    expect(notices(calls).map((a) => [a.valores?.organization_id, a.valores?.title])).toEqual([
      [ORG, TITULO],
      [ORG_B, TITULO],
    ]);
    expect(notices(calls)[0]?.valores?.body).toContain("2 mensagens seguem");
    expect(notices(calls)[1]?.valores?.body).toContain("One message follows");
  });

  it("from 1 to 2 messages with the warning open: do not open another", async () => {
    const open = { status: "open", created_at: minutesBehind(10) };
    const { client, chamadas: calls } = clientDouble([waiting({ id: "a1" }), waiting({ id: "a2" })], {
      ultimoAviso: open,
    });
    const r = await recoverStuckMessages(client as never, NOW, "req-7");

    expect(notices(calls)).toEqual([]);
    expect(r.esperando).toBe(0);
  });

  it("the warning was resolved, the same stopped message does not open it again", async () => {
    const { client, chamadas: calls } = clientDouble([waiting({ created_at: minutesBehind(40) })], {
      ultimoAviso: { status: "resolved", created_at: minutesBehind(20) },
    });
    const r = await recoverStuckMessages(client as never, NOW, "req-8");

    expect(notices(calls)).toEqual([]);
    expect(r.esperando).toBe(0);
  });

  it("the warning resolved, message that expired after it reopens", async () => {
    const { client, chamadas: calls } = clientDouble([waiting({ created_at: minutesBehind(16) })], {
      ultimoAviso: { status: "resolved", created_at: minutesBehind(30) },
    });
    const r = await recoverStuckMessages(client as never, NOW, "req-9");

    expect(notices(calls)).toHaveLength(1);
    expect(r.esperando).toBe(1);
  });

  it("the one who was born BEFORE the warning and expired AFTER it still warns", async () => {

    const { client, chamadas: calls } = clientDouble([waiting({ created_at: minutesBehind(20) })], {
      ultimoAviso: { status: "resolved", created_at: minutesBehind(10) },
    });
    await recoverStuckMessages(client as never, NOW, "req-10");

    expect(notices(calls)).toHaveLength(1);
  });

  it("Without being able to read the last warning, don't open another one: doubling a critical is worse than waiting for the round", async () => {
    const { client, chamadas: calls } = clientDouble([waiting()], { erroNoAviso: true });
    const r = await recoverStuckMessages(client as never, NOW, "req-11");

    expect(notices(calls)).toEqual([]);
    expect(r.esperando).toBe(0);
  });
});

describe("the round that opened notice leaves a trace", () => {
  const order = () => new NextRequest("http://localhost/api/v1/cron/recover-stuck-messages");

  it("round with audit notice", async () => {
    adminCurrent.client = clientDouble([{ ...waiting(), created_at: new Date(Date.now() - 16 * 60_000).toISOString() }]).client;
    await GET(order());

    expect(auditMock).toHaveBeenCalledTimes(1);
    expect(auditMock.mock.calls[0]?.[0]).toMatchObject({
      action: "message.recover_stuck_run",
      metadata: { failed: 0, esperando: 1 },
    });
  });

  it("control: round that did nothing does not occupy an audit line", async () => {
    adminCurrent.client = clientDouble([]).client;
    await GET(order());

    expect(auditMock).not.toHaveBeenCalled();
  });
});
