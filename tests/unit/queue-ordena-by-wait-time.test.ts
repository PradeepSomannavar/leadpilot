import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { listConversationsHandler } from "@/app/api/v1/conversations/_handler";
import { getQueuePosition, getQueuePositions } from "@/lib/routing/queue";

interface Call {
  tabela: string;
  metodo: string;
  args: unknown[];
}


function fakeSupabase() {
  const calls: Call[] = [];
  const client = {
    from: (table: string) => {
      const proxy: Record<string, unknown> = new Proxy(
        {},
        {
          get(t, prop) {
            if (prop === "then") {
              return (ok: (v: unknown) => unknown) => ok({ data: [], error: null });
            }
            return (...args: unknown[]) => {
              calls.push({ tabela: table, metodo: String(prop), args });
              return proxy;
            };
          },
        },
      );
      return proxy;
    },
  };
  return { client: client as never, chamadas: calls };
}

const ctx = {
  organization_id: "org-1",
  requestId: "req-1",
  actor: { type: "user" as const, id: "user-1" },
} as never;

async function list(query: Record<string, unknown>) {
  const { client, chamadas: calls } = fakeSupabase();
  await listConversationsHandler(client, ctx, { limit: 50, ...query } as never);
  return calls;
}

function ordersRequests(c: Call[]): string[] {
  return c
    .filter((x) => x.tabela === "conversations" && x.metodo === "order")
    .map((x) => {
      const [column, options] = x.args as [
        string,
        { ascending?: boolean; nullsFirst?: boolean } | undefined,
      ];
      const direction = options?.ascending ? "crescente" : "decrescente";
      const nulos = options?.nullsFirst ? "nulos-primeiro" : "nulos-por-último";
      return `${column} ${direction} (${nulos})`;
    });
}

const WAIT = [
  "awaiting_since crescente (nulos-por-último)",
  "id crescente (nulos-por-último)",
];

const ACTIVITY = [
  "last_message_at decrescente (nulos-por-último)",
  "id decrescente (nulos-por-último)",
];

describe("the Queue asks the bank for the order by waiting time", () => {
  it("⭐ the Queue tab: `awaiting_since` increasing, who waits the longest first", async () => {
    const c = await list({ comando: ["aguardando"] });
    expect(ordersRequests(c)).toEqual(WAIT);
  });

  it("⭐ the legacy path (`assigned_to=unassigned`) asks for the SAME order", async () => {
    const c = await list({ assigned_to: "unassigned" });
    expect(ordersRequests(c)).toEqual(WAIT);
  });

  it("CONTROL: outside the Queue, the order is by RECENT ACTIVITY", async () => {
    expect(ordersRequests(await list({}))).toEqual(ACTIVITY);
    expect(ordersRequests(await list({ comando: ["humano"] }))).toEqual(ACTIVITY);
  });

  it("⛔ the order is issued in the SAME query that already filters the organization", async () => {
    const c = await list({ comando: ["aguardando"] });
    expect(c.filter((x) => x.tabela === "conversations" && x.metodo === "eq").map((x) => x.args.join(":"))).toContain(
      "organization_id:org-1",
    );
    expect(c.filter((x) => x.metodo === "order").length).toBeGreaterThan(0);
  });
});

describe("the position of the line comes from the SAME ordering of the list", () => {
  it("⭐ the position map asks for the SAME order as the list", async () => {
    const { client, chamadas: calls } = fakeSupabase();
    await getQueuePositions(client, "org-1");
    expect(ordersRequests(calls)).toEqual(WAIT);
  });

  it("⭐ the number the customer hears counts by the same customer clock", async () => {
    const { client, chamadas: calls } = fakeSupabase();
    const entry = "2026-09-16T12:00:00.000Z";
    await getQueuePosition(client, "org-1", entry, new Date());
    const ltes = calls.filter((x) => x.metodo === "lte").map((x) => x.args.join(":"));
    expect(ltes).toContain(`awaiting_since:${entry}`);
  });
});

describe("the ruler of order has only one place", () => {
  const ROOT = join(__dirname, "..", "..");
  const source = (path: string) => readFileSync(join(ROOT, path), "utf8");

  it("⭐ route and positions read `ORDEM_DA_ESPERA` instead of writing yours", () => {
    for (const path of [
      "app/api/v1/conversations/_handler.ts",
      "lib/routing/queue.ts",
    ]) {
      expect(source(path), `${path}: ordem da fila fora de ORDEM_DA_ESPERA`).toContain(
        "WAIT_ORDER",
      );
    }
  });

  it("⭐ Fila’s PREDICATE also comes from just one place", () => {
    const PROHIBITED = /includes\(\s*["']aguardando["']\s*\)/;

    expect(PROHIBITED.test('filters.comando?.includes("aguardando")')).toBe(true);

    for (const path of [
      "app/api/v1/conversations/_handler.ts",
      "components/inbox/ConversationList.tsx",
    ]) {
      const withoutComments = source(path)
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/^\s*\/\/.*$/gm, "");
      expect(withoutComments, `${path}: o predicado da Fila voltou a ser escrito à mão`).not.toMatch(
        PROHIBITED,
      );
      expect(source(path), `${path}: não usa ehAFila`).toContain("matchesQueue(");
    }
  });

  it("⛔ the literal did not return as its own ruler — and the fence bites", () => {
    const PROHIBITED = /\.order\(\s*["']last_inbound_at["']/;


    expect(PROHIBITED.test('.order("last_inbound_at", { ascending: true })')).toBe(true);

    for (const path of ["app/api/v1/conversations/_handler.ts", "lib/routing/queue.ts"]) {
      const withoutComments = source(path)
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/^\s*\/\/.*$/gm, "");
      expect(withoutComments, `${path}: ordem da espera escrita à mão`).not.toMatch(PROHIBITED);
    }
  });
});
