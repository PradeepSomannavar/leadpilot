import { describe, expect, it } from "vitest";

import { createSupabaseSilenceSweepDb } from "./silence-sweep";

function fakeAdmin(replies: Array<Array<{ contact_id: string }>>) {
  const queries: Array<Array<{ metodo: string; args: unknown[] }>> = [];
  const from = (table: string) => {
    const calls: Array<{ metodo: string; args: unknown[] }> = [{ metodo: "from", args: [table] }];
    const rows = replies[queries.length] ?? [];
    queries.push(calls);
    const chain: Record<string, unknown> = new Proxy(
      {},
      {
        get(_target, prop) {
          if (prop === "then") {
            return (resolve: (value: unknown) => unknown) => resolve({ data: rows, error: null });
          }
          return (...args: unknown[]) => {
            calls.push({ metodo: String(prop), args });
            return chain;
          };
        },
      },
    );
    return chain;
  };
  return { admin: { from } as never, consultas: queries };
}

describe("createSupabaseSilenceSweepDb().loadContatosComInscricaoViva — production query", () => {
  it("matches unique-index criteria: organization and LIVE statuses across all flows", async () => {
    const { admin, consultas: queriesLocal } = fakeAdmin([[]]);
    await createSupabaseSilenceSweepDb(admin).loadContatosComInscricaoViva("org-1", ["c-1"]);

    expect(queriesLocal).toHaveLength(1);
    const callsLocal = queriesLocal[0]!;
    expect(callsLocal[0]).toEqual({ metodo: "from", args: ["followup_enrollments"] });
    expect(callsLocal).toContainEqual({ metodo: "eq", args: ["organization_id", "org-1"] });
    expect(callsLocal).toContainEqual({
      metodo: "in",
      args: ["status", ["active", "waiting_reply", "paused_handoff", "paused_manual"]],
    });
    expect(callsLocal).toContainEqual({ metodo: "in", args: ["contact_id", ["c-1"]] });
    expect(callsLocal.some((c) => c.args[0] === "pointer_id")).toBe(false);
  });

  it("queries batches of 100 contacts and combines Sets", async () => {
    const ids = Array.from({ length: 250 }, (_, i) => `c-${i}`);
    const { admin, consultas: queriesLocal2 } = fakeAdmin([[{ contact_id: "c-3" }], [{ contact_id: "c-150" }], [{ contact_id: "c-249" }]]);

    const live = await createSupabaseSilenceSweepDb(admin).loadContatosComInscricaoViva("org-1", ids);

    const batches = queriesLocal2.map(
      (callsLocal2) => (callsLocal2.find((c) => c.metodo === "in" && c.args[0] === "contact_id")?.args[1] as string[]).length,
    );
    expect(batches).toEqual([100, 100, 50]);
    expect(live).toEqual(new Set(["c-3", "c-150", "c-249"]));
  });

  it("empty lists avoid database queries", async () => {
    const { admin, consultas: queriesLocal3 } = fakeAdmin([[{ contact_id: "não deveria aparecer" }]]);
    const liveLocal = await createSupabaseSilenceSweepDb(admin).loadContatosComInscricaoViva("org-1", []);

    expect(liveLocal).toEqual(new Set());
    expect(queriesLocal3).toHaveLength(0);
  });
});
