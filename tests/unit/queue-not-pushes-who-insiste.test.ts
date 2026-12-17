import { describe, expect, it } from "vitest";

import { listConversationsHandler } from "@/app/api/v1/conversations/_handler";
import { conversationWait } from "@/lib/inbox/command-of-the-conversation";

interface Conversation {
  awaiting_since: string | null;
  last_inbound_at: string | null;
  last_outbound_at: string | null;
  last_message_at: string | null;
  service_closed_at: string | null;
}

const LESS_INFINITE = Number.NEGATIVE_INFINITY;
const t = (iso: string | null): number => (iso === null ? LESS_INFINITE : Date.parse(iso));
const iso = (ms: number): string | null =>
  ms === LESS_INFINITE ? null : new Date(ms).toISOString();


const T = (hhmm: string): string => `2026-09-16T${hhmm}:00.000Z`;

function conversationEmpty(): Conversation {
  return {
    awaiting_since: null,
    last_inbound_at: null,
    last_outbound_at: null,
    last_message_at: null,
    service_closed_at: null,
  };
}

function receive(conv: Conversation, direction: "inbound" | "outbound", at: string): Conversation {
  const c = { ...conv };
  const p = t(at);
  const waitPrevious = c.awaiting_since;
  const startDoService = t(c.service_closed_at);

  if (direction === "inbound") {
    if (p <= t(c.last_outbound_at)) {


      c.awaiting_since = waitPrevious ?? iso(Math.max(t(c.last_inbound_at), p));
    } else if (
      t(waitPrevious) > t(c.last_outbound_at) &&
      t(waitPrevious) > startDoService
    ) {


      c.awaiting_since = iso(Math.min(t(waitPrevious), p));
    } else {


      c.awaiting_since = at;
    }
    c.last_inbound_at = iso(Math.max(t(c.last_inbound_at), p));
  } else {
    c.awaiting_since =
      waitPrevious !== null && p < t(waitPrevious)
        ? waitPrevious
        : c.last_inbound_at;
    c.last_outbound_at = iso(Math.max(t(c.last_outbound_at), p));
  }
  c.last_message_at = iso(Math.max(t(c.last_message_at), p));
  return c;
}

describe("the waiting rule is the beginning of it, not the end (migration 0267)", () => {
  it("⭐ 10:00 · 10:05 · the customer insists on 10:10 — his wait is still 10:00", () => {
    let a = conversationEmpty();
    let b = conversationEmpty();

    a = receive(a, "inbound", T("10:00"));
    b = receive(b, "inbound", T("10:05"));
    a = receive(a, "inbound", T("10:10"));



    expect(a.last_inbound_at).toBe(T("10:10"));
    expect(b.last_inbound_at).toBe(T("10:05"));


    expect(a.awaiting_since).toBe(T("10:00"));
    expect(b.awaiting_since).toBe(T("10:05"));
    expect(t(a.awaiting_since)).toBeLessThan(t(b.awaiting_since));
  });

  it("the attendant's response ends the wait — the ball goes back to the customer", () => {
    let a = conversationEmpty();
    a = receive(a, "inbound", T("10:00"));
    a = receive(a, "inbound", T("10:10"));
    expect(a.awaiting_since).toBe(T("10:00"));

    a = receive(a, "outbound", T("10:12"));
    expect(a.awaiting_since).toBe(T("10:10"));



    a = receive(a, "inbound", T("10:20"));
    expect(a.awaiting_since).toBe(T("10:20"));
  });

  it("out-of-order output does not respond to saved wait", () => {
    let a = conversationEmpty();
    a = receive(a, "inbound", T("10:00"));
    a = receive(a, "outbound", T("09:50"));
    expect(a.awaiting_since).toBe(T("10:00"));
  });

  it("delayed message from customer does not reopen waiting already answered", () => {
    let a = conversationEmpty();
    a = receive(a, "inbound", T("10:00"));
    a = receive(a, "outbound", T("10:12"));
    expect(a.awaiting_since).toBe(T("10:00"));



    a = receive(a, "inbound", T("10:05"));
    a = receive(a, "inbound", T("10:06"));
    expect(a.awaiting_since).toBe(T("10:00"));


    a = receive(a, "inbound", T("10:15"));
    expect(a.awaiting_since).toBe(T("10:15"));
  });
});

interface OrderRequested {
  coluna: string;
  opcoes: { ascending?: boolean; nullsFirst?: boolean } | undefined;
}

function fakeSupabase(rowsLocal: Array<Record<string, unknown>>) {
  const ordersRequests: OrderRequested[] = [];

  const apply = (rows: Array<Record<string, unknown>>): Array<Record<string, unknown>> => {
    const ordenadas = [...rows];
    for (const order of [...ordersRequests].reverse()) {
      const { coluna: column, opcoes: options } = order;
      const sign = options?.ascending ? 1 : -1;
      const nullsFirst = options?.nullsFirst ?? false;
      ordenadas.sort((x, y) => {
        const a = x[column];
        const b = y[column];
        if (a === b) return 0;
        if (a === null || a === undefined) return nullsFirst ? -1 : 1;
        if (b === null || b === undefined) return nullsFirst ? 1 : -1;
        return a < b ? -sign : sign;
      });
    }
    return ordenadas;
  };

  const client = {
    from: (table: string) => {
      let result: Array<Record<string, unknown>> =
        table === "conversations" ? [...rowsLocal] : [];
      let ceiling = Number.POSITIVE_INFINITY;

      const chain: Record<string, unknown> = new Proxy(
        {},
        {
          get(target, prop) {
            if (prop === "then") {
              return (ok: (v: unknown) => unknown) =>
                ok({ data: apply(result).slice(0, ceiling), error: null });
            }
            return (...args: unknown[]) => {
              if (prop === "eq") {
                const [column, value] = args as [string, unknown];
                result = result.filter((r) => r[column] === value);
              } else if (prop === "in") {
                const [column, values] = args as [string, unknown[]];
                result = result.filter((r) => values.includes(r[column]));
              } else if (prop === "order") {
                const [column, options] = args as [string, OrderRequested["opcoes"] | undefined];
                ordersRequests.push({ coluna: column, opcoes: options });
              } else if (prop === "limit") {
                ceiling = args[0] as number;
              }
              return chain;
            };
          },
        },
      );
      return chain;
    },
  };

  return { client: client as never, ordensPedidas: ordersRequests };
}

const ctx = {
  organization_id: "org-1",
  requestId: "req-1",
  actor: { type: "user" as const, id: "user-1" },
} as never;


function row(id: string, awaitingSince: string, lastInboundAt: string) {
  return {
    id,
    organization_id: "org-1",
    comando_da_conversa: "aguardando",
    awaiting_since: awaitingSince,
    last_inbound_at: lastInboundAt,
    last_message_at: lastInboundAt,
    last_outbound_at: null,
    created_at: T("09:00"),
  };
}

describe("the Queue tab returns the customer who insists on the front", () => {
  it("⭐ A (waiting since 10:00 am) comes before B (waiting since 10:05 am)", async () => {


    const { client, ordensPedidas: ordersRequests } = fakeSupabase([
      row("conv-b", T("10:05"), T("10:05")),
      row("conv-a", T("10:00"), T("10:10")),
    ]);

    const r = await listConversationsHandler(
      client,
      ctx,
      { limit: 50, comando: ["aguardando"] } as never,
    );

    expect(r.conversations.map((c) => c.id)).toEqual(["conv-a", "conv-b"]);



    expect(ordersRequests.map((o) => o.coluna)).toEqual(["awaiting_since", "id"]);
    const firstOrder = ordersRequests[0];
    if (firstOrder === undefined) throw new Error("a rota não pediu ordem nenhuma");
    expect(firstOrder.opcoes).toEqual({ ascending: true, nullsFirst: false });
  });

  it("the pill and the singing time read at the SAME moment that the list is ordered", async () => {
    const { client } = fakeSupabase([
      row("conv-b", T("10:05"), T("10:05")),
      row("conv-a", T("10:00"), T("10:10")),
    ]);

    const r = await listConversationsHandler(
      client,
      ctx,
      { limit: 50, comando: ["aguardando"] } as never,
    );

    const first = r.conversations[0];
    if (first === undefined) throw new Error("a Fila veio vazia");
    expect(first.id).toBe("conv-a");


    expect(conversationWait(first)).toBe(T("10:00"));
  });

  it("those who have never received a message from the customer go to the bottom, not the top", async () => {
    const { client } = fakeSupabase([
      { ...row("conv-sem-mensagem", T("10:00"), T("10:00")), awaiting_since: null },
      row("conv-b", T("10:05"), T("10:05")),
    ]);

    const r = await listConversationsHandler(
      client,
      ctx,
      { limit: 50, comando: ["aguardando"] } as never,
    );

    expect(r.conversations.map((c) => c.id)).toEqual(["conv-b", "conv-sem-mensagem"]);
  });

  it("the recent activity tab continues by last message", async () => {
    const { client, ordensPedidas: ordersRequests } = fakeSupabase([
      row("conv-b", T("10:05"), T("10:05")),
      row("conv-a", T("10:00"), T("10:10")),
    ]);

    const r = await listConversationsHandler(client, ctx, { limit: 50 } as never);

    expect(ordersRequests.map((o) => o.coluna)).toEqual([
      "last_message_at",
      "id",
    ]);
    expect(r.conversations.map((c) => c.id)).toEqual(["conv-a", "conv-b"]);
  });
});
