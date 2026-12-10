import { describe, expect, it } from "vitest";

import { listConversationsHandler } from "@/app/api/v1/conversations/_handler";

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

const inConversations = (c: Call[], metodo: string) =>
  c.filter((x) => x.tabela === "conversations" && x.metodo === metodo);

describe("the unread filter becomes a query predicate", () => {
  it("⭐ with `unread`, the query asks the bank for only unread items", async () => {
    const c = await list({ unread: true });
    const gts = inConversations(c, "gt");
    expect(gts.map((x) => x.args.join(":"))).toContain("unread_count_for_assignee:0");
  });

  it("CONTROL: without `unread`, no unread predicate is issued", async () => {


    const c = await list({});
    const gts = inConversations(c, "gt").map((x) => x.args.join(":"));
    expect(gts).not.toContain("unread_count_for_assignee:0");
  });

  it("⛔ the COMPOSE predicate on the query that already filters the organization", async () => {
    const c = await list({ unread: true });
    const orgs = inConversations(c, "eq").map((x) => x.args.join(":"));
    expect(orgs).toContain("organization_id:org-1");

    expect(inConversations(c, "gt").length).toBeGreaterThan(0);
  });

  it("combines with other filters instead of competing with them", async () => {

    const c = await list({ unread: true, exclude_finished: true });
    expect(inConversations(c, "gt").length).toBeGreaterThan(0);
    expect(inConversations(c, "not").length + inConversations(c, "neq").length).toBeGreaterThan(0);
  });
});
