import { ptBR } from "date-fns/locale";
import { describe, expect, it } from "vitest";

import { listConversationsHandler } from "@/app/api/v1/conversations/_handler";
import { esperaDaConversa, rotuloDaEspera } from "@/lib/inbox/comando-da-conversa";
import { getQueuePositions } from "@/lib/routing/queue";

const T = (hhmm: string): string => `2026-09-16T${hhmm}:00.000Z`;

const NOW = new Date(T("10:20"));

const ctx = {
  organization_id: "org-1",
  requestId: "req-1",
  actor: { type: "user" as const, id: "user-1" },
} as never;

function fakeSupabase(rows: Array<Record<string, unknown>>) {
  const client = {
    from: (table: string) => {
      let result: Array<Record<string, unknown>> =
        table === "conversations" ? [...rows] : [];
      let ceiling = Number.POSITIVE_INFINITY;
      const orders: Array<{ coluna: string; opcoes?: { ascending?: boolean; nullsFirst?: boolean } }> = [];

      const apply = (): Array<Record<string, unknown>> => {
        const ordenadas = [...result];
        for (const order of [...orders].reverse()) {
          const { coluna: column, opcoes: options } = order;
          const sign = options?.ascending ? 1 : -1;
          const nullsFirst = options?.nullsFirst ?? false;
          ordenadas.sort((x, y) => {
            const a = x[column];
            const b = y[column];
            if (a === b) return 0;
            if (a === null || a === undefined) return nullsFirst ? -1 : 1;
            if (b === null || b === undefined) return nullsFirst ? 1 : -1;
            return (a as string) < (b as string) ? -sign : sign;
          });
        }
        return ordenadas;
      };

      const chain: Record<string, unknown> = new Proxy(
        {},
        {
          get(target, prop) {
            if (prop === "then") {
              return (ok: (v: unknown) => unknown) =>
                ok({ data: apply().slice(0, ceiling), error: null, count: apply().length });
            }
            return (...args: unknown[]) => {
              if (prop === "eq") {
                const [column, value] = args as [string, unknown];
                result = result.filter((r) => r[column] === value);
              } else if (prop === "in") {
                const [column, values] = args as [string, Array<unknown>];
                result = result.filter((r) => values.includes(r[column]));
              } else if (prop === "not") {
                const [column, operator, value] = args as [string, string, string];
                if (operator === "in") {
                  const proibidos = value.replace(/[()]/g, "").split(",");
                  result = result.filter((r) => !proibidos.includes(String(r[column])));
                }
              } else if (prop === "order") {
                const [column, options] = args as [string, { ascending?: boolean; nullsFirst?: boolean } | undefined];
                orders.push({ coluna: column, opcoes: options });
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
  return client as never;
}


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

describe("the three ends of the wait agree (issue #990)", () => {
  it("⭐ order, line text and AI position come from the SAME ruler", async () => {
    const client = fakeSupabase([

      row("conv-b", T("10:05"), T("10:05")),

      row("conv-a", T("10:00"), T("10:10")),
    ]);

    const r = await listConversationsHandler(client, ctx, {
      limit: 50,
      comando: ["aguardando"],
    } as never);


    expect(r.conversations.map((c) => c.id)).toEqual(["conv-a", "conv-b"]);

    const a = r.conversations[0];
    if (a === undefined) throw new Error("a Fila veio vazia");


    expect(a.awaiting_since).toBe(T("10:00"));
    expect(a.last_inbound_at).toBe(T("10:10"));

    expect(rotuloDaEspera(esperaDaConversa(a), NOW, (text) => text, ptBR)).toBe(
      "Waiting há 20 minutos",
    );

    const b = r.conversations[1];
    if (b === undefined) throw new Error("a Fila veio com uma conversa só");
    expect(rotuloDaEspera(esperaDaConversa(b), NOW, (text) => text, ptBR)).toBe(
      "Waiting há 15 minutos",
    );

    const positions = await getQueuePositions(client, "org-1");
    expect(positions.get("conv-a")).toBe(1);
    expect(positions.get("conv-b")).toBe(2);



  });

  it("who has never received a message from the customer: last position, without inventing waiting", async () => {
    const client = fakeSupabase([
      { ...row("conv-sem-mensagem", T("10:00"), T("10:00")), awaiting_since: null },
      row("conv-b", T("10:05"), T("10:05")),
    ]);

    const r = await listConversationsHandler(client, ctx, {
      limit: 50,
      comando: ["aguardando"],
    } as never);

    expect(r.conversations.map((c) => c.id)).toEqual(["conv-b", "conv-sem-mensagem"]);



    const withoutMessage = r.conversations[1];
    if (withoutMessage === undefined) throw new Error("a conversa sem mensagem sumiu");
    expect(esperaDaConversa({ awaiting_since: null, last_inbound_at: null, created_at: null })).toBeNull();
    expect(rotuloDaEspera(null, NOW, (text) => text, ptBR)).toBe("Waiting");
  });
});
