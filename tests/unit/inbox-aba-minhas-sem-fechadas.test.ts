import { describe, expect, it, vi } from "vitest";

import { listConversationsHandler } from "@/app/api/v1/conversations/_handler";
import { tabToFilter } from "@/components/inbox/InboxLayout";
import { CONVERSATION_TERMINAL_STATUSES, listConversationsQuerySchema } from "@/lib/schemas";

describe("tabToFilter — what each tab means", () => {
  it("Mine orders mine WITHOUT the terminals", () => {
    expect(tabToFilter("mine")).toEqual({ assigned_to: "me", exclude_finished: true });
  });

  it("Closed continues to show the closed ones — otherwise there’s no place to see them", () => {
    expect(tabToFilter("closed")).toEqual({ status: "closed" });
  });

  it("the Queue asks WHO is in charge, not the status — and the value changed by measurement", () => {
    expect(tabToFilter("unassigned")).toEqual({ comando: ["aguardando", "ninguem"] });
  });

  it("in an automatic SEM org, Fila also brings what no one is attending to", () => {
    expect(tabToFilter("unassigned", false)).toEqual({
      comando: ["aguardando", "ninguem", "automatico"],
    });
  });

  it("the automatic tab asks for the ENGINE ruler, not `ai_handling`", () => {
    expect(tabToFilter("ai")).toEqual({ comando: ["automatico"] });
  });

  it("the other tabs do not get the table filter", () => {
    expect(tabToFilter("unassigned").exclude_finished).toBeUndefined();
    expect(tabToFilter("all").exclude_finished).toBeUndefined();
    expect(tabToFilter("ai").exclude_finished).toBeUndefined();
  });
});

describe("route schema", () => {
  it("accepts exclude_finished", () => {
    const r = listConversationsQuerySchema.safeParse({ exclude_finished: true });
    expect(r.success).toBe(true);
    expect(r.success && r.data.exclude_finished).toBe(true);
  });

  it("without the parameter, it is undefined — no tab inherits the filter without asking", () => {
    const r = listConversationsQuerySchema.safeParse({});
    expect(r.success && r.data.exclude_finished).toBeUndefined();
  });

  it("the terminal states are closed and archived", () => {
    expect([...CONVERSATION_TERMINAL_STATUSES]).toEqual(["closed", "archived"]);
  });
});


function fakeSupabase() {
  const calls: { metodo: string; args: unknown[] }[] = [];
  const proxy: Record<string, unknown> = new Proxy(
    {},
    {
      get(t, prop) {
        if (prop === "then") {
          return (ok: (v: unknown) => unknown) => ok({ data: [], error: null });
        }
        return (...args: unknown[]) => {
          calls.push({ metodo: String(prop), args });
          return proxy;
        };
      },
    },
  ) as Record<string, unknown>;
  return { client: { from: () => proxy } as never, chamadas: calls };
}

const ctx = {
  organization_id: "org-1",
  requestId: "req-1",
  actor: { type: "user" as const, id: "user-1" },
} as never;

async function run(q: Record<string, unknown>) {
  const { client, chamadas: calls } = fakeSupabase();
  await listConversationsHandler(client, ctx, { limit: 50, ...q } as never);
  return calls;
}


const hasNotTerminal = (calls: { metodo: string; args: unknown[] }[]) =>
  calls.some(
    (c) =>
      c.metodo === "not" &&
      c.args[0] === "status" &&
      c.args[1] === "in" &&
      String(c.args[2]).includes("closed") &&
      String(c.args[2]).includes("archived"),
  );

describe("listConversationsHandler — predicado", () => {
  it("with exclude_finished, excludes the terminals in the BANK (not on the screen)", async () => {
    expect(hasNotTerminal(await run({ assigned_to: "me", exclude_finished: true }))).toBe(true);
  });

  it("without exclude_finished, does NOT exclude anything — All and Closed remain intact", async () => {
    expect(hasNotTerminal(await run({ assigned_to: "me" }))).toBe(false);
    expect(hasNotTerminal(await run({ status: "closed" }))).toBe(false);
  });

  it("terminal status + exclude_finished applies BOTH: contradiction returns empty", async () => {
    const calls = await run({ status: ["closed"], exclude_finished: true });
    expect(calls.some((c) => c.metodo === "in" && c.args[0] === "status")).toBe(true);
    expect(hasNotTerminal(calls)).toBe(true);
  });

  it("continues filtering by organization — the new filter does not displace the tenant filter", async () => {
    const calls = await run({ assigned_to: "me", exclude_finished: true });
    expect(
      calls.some((c) => c.metodo === "eq" && c.args[0] === "organization_id" && c.args[1] === "org-1"),
    ).toBe(true);
  });
});

describe("mine counter", () => {
  it("uses the same set of terminal states as the flap", async () => {
    const { readFileSync } = await import("node:fs");
    const source = readFileSync("app/api/v1/conversations/counts/route.ts", "utf8");

    expect(source).toContain("CONVERSATION_TERMINAL_STATUSES");
    expect(source).toMatch(/assigned_to_user_id[\s\S]{0,200}not\(\s*"status"\s*,\s*"in"/);
  });
});

vi.resetModules();
