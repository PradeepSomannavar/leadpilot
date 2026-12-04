import { describe, expect, it } from "vitest";

import { listConversationsHandler } from "@/app/api/v1/conversations/_handler";

interface Call {
  tabela: string;
  metodo: string;
  args: unknown[];
}


function fakeSupabase() {
  const calls: Call[] = [];
  const queries: string[] = [];
  const client = {
    from: (table: string) => {
      queries.push(table);
      const proxy: Record<string, unknown> = new Proxy(
        {},
        {
          get(tLocal, prop) {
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
  return { client: client as never, chamadas: calls, consultas: queries };
}

const ctx = {
  organization_id: "org-1",
  requestId: "req-1",
  actor: { type: "user" as const, id: "user-1" },
} as never;

const CONTACT = "22222222-2222-4222-8222-222222222222";

async function list(query: Record<string, unknown>) {
  const { client, chamadas: calls, consultas: queries } = fakeSupabase();
  await listConversationsHandler(client, ctx, { limit: 50, ...query } as never);
  return { chamadas: calls, consultas: queries };
}

const inConversations = (c: Call[], metodo: string) =>
  c.filter((x) => x.tabela === "conversations" && x.metodo === metodo);

const index = (c: Call[], metodo: string, args: string) =>
  c.findIndex((x) => x.tabela === "conversations" && x.metodo === metodo && x.args.join(":") === args);

describe("the contact filter becomes a query predicate", () => {
  it("⭐ with `contact_id`, the query asks the bank only for his conversations", async () => {
    const { chamadas: calls } = await list({ contact_id: CONTACT });
    const eqs = inConversations(calls, "eq").map((x) => x.args.join(":"));
    expect(eqs).toContain(`contact_id:${CONTACT}`);
  });

  it("CONTROL: without `contact_id`, no contact predicate is emitted", async () => {


    const { chamadas: calls } = await list({});
    const eqs = inConversations(calls, "eq").map((x) => x.args.join(":"));
    expect(eqs).not.toContain(`contact_id:${CONTACT}`);
    expect(eqs.some((e) => e.startsWith("contact_id:"))).toBe(false);
  });

  it("⛔ the COMPOSE predicate on the query that already filters the organization", async () => {
    const { chamadas: calls, consultas: queries } = await list({ contact_id: CONTACT });
    const eqs = inConversations(calls, "eq").map((x) => x.args.join(":"));
    expect(eqs).toContain("organization_id:org-1");
    expect(eqs).toContain(`contact_id:${CONTACT}`);

    expect(queries.filter((t) => t === "conversations")).toHaveLength(1);
  });

  it("⭐ the predicate comes out IN THE SAME query as `.limit` — the cursor describes the contact", async () => {
    const { chamadas: calls, consultas: queries } = await list({ contact_id: CONTACT });
    expect(index(calls, "eq", `contact_id:${CONTACT}`)).toBeGreaterThanOrEqual(0);
    expect(calls.filter((x) => x.tabela === "conversations" && x.metodo === "limit")).toHaveLength(1);
    expect(queries.filter((t) => t === "conversations")).toHaveLength(1);
  });

  it("combines with other filters instead of competing with them", async () => {
    const { chamadas: calls } = await list({ contact_id: CONTACT, unread: true, status: ["open"] });
    const eqs = inConversations(calls, "eq").map((x) => x.args.join(":"));
    expect(eqs).toContain("organization_id:org-1");
    expect(eqs).toContain(`contact_id:${CONTACT}`);


    const ins = inConversations(calls, "in");
    expect(ins.map((x) => x.args[0])).toContain("status");
    expect(JSON.stringify(ins.find((x) => x.args[0] === "status")?.args)).toContain("open");
    const gts = inConversations(calls, "gt").map((x) => x.args.join(":"));
    expect(gts).toContain("unread_count_for_assignee:0");
  });
});
