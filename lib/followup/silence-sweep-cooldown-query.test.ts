import { describe, expect, it } from "vitest";

import { createSupabaseSilenceSweepDb } from "./silence-sweep";

function fakeAdmin(rows: Array<{ contact_id: string }>) {
  const calls: Array<{ metodo: string; args: unknown[] }> = [];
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
  return { admin: { from: () => chain } as never, chamadas: calls };
}

describe("createSupabaseSilenceSweepDb().loadContactIdsEmCooldown — production query", () => {
  it("filters by attempt-end updated_at, NOT start-time started_at", async () => {
    const { admin, chamadas: callsLocal } = fakeAdmin([{ contact_id: "c-1" }]);
    const db = createSupabaseSilenceSweepDb(admin);

    await db.loadContactIdsEmCooldown("org-1", "pointer-1", ["c-1"], "2026-09-25T10:00:00.000Z");

    const gte = callsLocal.find((c) => c.metodo === "gte");
    expect(gte?.args).toEqual(["updated_at", "2026-09-25T10:00:00.000Z"]);
    expect(callsLocal.some((c) => c.metodo === "gte" && c.args[0] === "started_at")).toBe(false);
  });

  it("excludes LIVE statuses already protected by unique index", async () => {
    const { admin, chamadas: callsLocal2 } = fakeAdmin([]);
    const db = createSupabaseSilenceSweepDb(admin);

    await db.loadContactIdsEmCooldown("org-1", "pointer-1", ["c-1"], "2026-09-25T10:00:00.000Z");

    const not = callsLocal2.find((c) => c.metodo === "not" && c.args[0] === "status");
    expect(not?.args).toEqual(["status", "in", "(active,waiting_reply,paused_handoff,paused_manual)"]);
  });

  it("converts returned rows into contact_id Set", async () => {
    const { admin } = fakeAdmin([{ contact_id: "c-1" }, { contact_id: "c-2" }]);
    const db = createSupabaseSilenceSweepDb(admin);

    const result = await db.loadContactIdsEmCooldown(
      "org-1",
      "pointer-1",
      ["c-1", "c-2", "c-3"],
      "2026-09-25T10:00:00.000Z",
    );

    expect(result).toEqual(new Set(["c-1", "c-2"]));
    expect(result.has("c-3")).toBe(false);
  });

  it("empty contactIds return empty Set without querying", async () => {
    const { admin, chamadas: callsLocal3 } = fakeAdmin([{ contact_id: "não deveria aparecer" }]);
    const db = createSupabaseSilenceSweepDb(admin);

    const resultLocal = await db.loadContactIdsEmCooldown("org-1", "pointer-1", [], "2026-09-25T10:00:00.000Z");

    expect(resultLocal).toEqual(new Set());
    expect(callsLocal3).toHaveLength(0);
  });
});
