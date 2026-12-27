import { describe, expect, it } from "vitest";

import { STUCK_AFTER_MS, recoverStuckMessages } from "@/app/api/v1/cron/recover-stuck-messages/route";

interface Call {
  tabela: string;
  op: string;
  filtros: Record<string, unknown>;
  valores?: Record<string, unknown>;
}

function clientDouble(presas: Record<string, unknown>[], updated?: Record<string, unknown>[]) {
  const calls: Call[] = [];
  const client = {
    rpc(fn: string, args: Record<string, unknown>) {
      calls.push({ tabela: `rpc:${fn}`, op: "rpc", filtros: {}, valores: args });
      return Promise.resolve({ error: null });
    },
    from(table: string) {
      const filters: Record<string, unknown> = {};
      let values: Record<string, unknown> | undefined;
      let op = "select";
      const chain: Record<string, unknown> = {
        select() {
          return chain;
        },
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
        gte() {
          return chain;
        },
        order() {
          return chain;
        },
        limit() {
          calls.push({ tabela: table, op, filtros: filters, valores: values });
          return Promise.resolve({ data: presas, error: null });
        },
        then(resolve: (r: unknown) => unknown) {
          calls.push({ tabela: table, op, filtros: filters, valores: values });
          return Promise.resolve(
            resolve({ data: updated ?? presas, error: null }),
          );
        },
      };
      return chain;
    },
  };
  return { client, chamadas: calls };
}

const NOW = new Date("2026-08-05T12:00:00.000Z");

function prey(over: Partial<Record<string, string>> = {}) {
  return {
    id: "11111111-1111-4111-8111-111111111111",
    organization_id: "22222222-2222-4222-8222-222222222222",
    conversation_id: "33333333-3333-4333-8333-333333333333",
    contact_id: "44444444-4444-4444-8444-444444444444",
    created_at: new Date(NOW.getTime() - 10 * 60 * 1000).toISOString(),
    sent_via: "ai",

    contacts: { phone_number: "+5531999990000" },
    ...over,
  };
}

describe("recover-stuck-messages", () => {
  it("the deadline is that of CLAUDE.md: 5 minutes", () => {
    expect(STUCK_AFTER_MS).toBe(5 * 60 * 1000);
  });

  it("search only outbound sending older than the deadline", async () => {
    const { client, chamadas: calls } = clientDouble([]);
    await recoverStuckMessages(client as never, NOW, "req-1");

    const search = calls.find((c) => c.tabela === "messages" && c.op === "select");
    expect(search).toBeDefined();
    expect(search?.filtros["eq:direction"]).toBe("outbound");
    expect(search?.filtros["eq:status"]).toBe("sending");
    expect(search?.filtros["lt:created_at"]).toBe(
      new Date(NOW.getTime() - STUCK_AFTER_MS).toISOString(),
    );
  });

  it("nothing stuck ⇒ doesn't write anything", async () => {
    const { client, chamadas: calls } = clientDouble([]);
    const r = await recoverStuckMessages(client as never, NOW, "req-2");

    expect(r).toEqual({ scanned: 0, failed: 0, organizations: 0, esperando: 0 });
    expect(calls.filter((c) => c.op !== "select")).toEqual([]);
  });

  it("failed mark with atomic claim in status=sending", async () => {
    const { client, chamadas: calls } = clientDouble([prey()]);
    const r = await recoverStuckMessages(client as never, NOW, "req-3");

    const upd = calls.find((c) => c.op === "update");
    expect(upd?.valores?.status).toBe("failed");
    expect(upd?.valores?.error_code).toBe("send_timeout");


    expect(
      upd?.filtros["eq:status"],
      "o UPDATE precisa carregar status=sending como claim — senão uma corrida com o ack vira falso 'failed'",
    ).toBe("sending");

    expect(upd?.filtros["eq:organization_id"]).toBe(prey().organization_id);
    expect(r.failed).toBe(1);
  });

  it("open ONE notice per organization, not one per message", async () => {
    const three = [
      prey({ id: "aaaaaaaa-0000-4000-8000-000000000001" }),
      prey({ id: "aaaaaaaa-0000-4000-8000-000000000002" }),
      prey({ id: "aaaaaaaa-0000-4000-8000-000000000003" }),
    ];
    const { client, chamadas: calls } = clientDouble(three);
    const r = await recoverStuckMessages(client as never, NOW, "req-4");

    const notices = calls.filter((c) => c.tabela === "agent_inbox_items");
    expect(notices).toHaveLength(1);
    expect(notices[0]?.valores?.kind).toBe("message_send_stuck");
    expect(notices[0]?.valores?.severity).toBe("critical");
    expect(String(notices[0]?.valores?.title)).toContain("3");
    expect(r).toEqual({ scanned: 3, failed: 3, organizations: 1, esperando: 0 });
  });

  it("issues message.failed per marked message (W-12)", async () => {
    const two = [
      prey({ id: "aaaaaaaa-0000-4000-8000-000000000001" }),
      prey({ id: "aaaaaaaa-0000-4000-8000-000000000002" }),
    ];
    const { client, chamadas: calls } = clientDouble(two);
    await recoverStuckMessages(client as never, NOW, "req-6");

    const emitidos = calls.filter((c) => c.tabela === "rpc:emit_event");
    expect(emitidos).toHaveLength(2);
    expect(emitidos[0]?.valores?.p_event_type).toBe("message.failed");
    expect(emitidos[0]?.valores?.p_organization_id).toBe(prey().organization_id);
    expect(emitidos.map((e) => e.valores?.p_entity_id).sort()).toEqual(
      two.map((m) => m.id).sort(),
    );
  });

  it("timeout's message.failed has the SAME contract as Meta's send and webhook (#1614)", async () => {
    const { client, chamadas: calls } = clientDouble([prey()]);
    await recoverStuckMessages(client as never, NOW, "req-7");

    const [event] = calls.filter((c) => c.tabela === "rpc:emit_event");
    expect(event?.valores).toMatchObject({
      p_entity_kind: "message",
      p_payload: {
        message_id: prey().id,
        conversation_id: prey().conversation_id,
        contact_id: prey().contact_id,
        contact: "+5531999990000",
        sent_via: "ai",
        erro: { codigo: "send_timeout", titulo: expect.stringContaining("5 min") },
      },
      p_metadata: { source: "recover-stuck-messages", request_id: "req-7" },
    });
  });

  it("the UPDATE that didn't catch anything doesn't become an event or warning (the lost race is silent)", async () => {
    const { client, chamadas: calls } = clientDouble([prey()], []);
    const r = await recoverStuckMessages(client as never, NOW, "req-5");

    expect(calls.filter((c) => c.tabela === "agent_inbox_items")).toEqual([]);
    expect(calls.filter((c) => c.tabela === "rpc:emit_event")).toEqual([]);
    expect(r).toEqual({ scanned: 1, failed: 0, organizations: 0, esperando: 0 });
  });
});
