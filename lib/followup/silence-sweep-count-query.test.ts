import { describe, expect, it } from "vitest";

import { createSupabaseSilenceSweepDb } from "./silence-sweep";

const MAX_ROWS = 1000;

function fakeAdmin(rows: Array<{ contact_id: string }>) {
  let queries = 0;
  const from = () => {
    queries += 1;
    let sliceLocal: [number, number] | null = null;
    const chain: Record<string, unknown> = new Proxy(
      {},
      {
        get(_target, prop) {
          if (prop === "then") {
            const [of, until] = sliceLocal ?? [0, rows.length - 1];
            const data = rows.slice(of, until + 1).slice(0, MAX_ROWS);
            return (resolve: (value: unknown) => unknown) => resolve({ data, error: null });
          }
          return (...args: unknown[]) => {
            if (prop === "range") sliceLocal = [args[0] as number, args[1] as number];
            return chain;
          };
        },
      },
    );
    return chain;
  };
  return { admin: { from } as never, consultas: () => queries };
}

describe("createSupabaseSilenceSweepDb().loadContagemDeInscricoes — paginated", () => {
  it("counts beyond PostgREST's 1000-row response limit", async () => {
    const rowsLocal = [
      ...Array.from({ length: 1500 }, () => ({ contact_id: "c-1" })),
      ...Array.from({ length: 3 }, () => ({ contact_id: "c-2" })),
    ];
    const { admin, consultas: queriesLocal } = fakeAdmin(rowsLocal);

    const count = await createSupabaseSilenceSweepDb(admin).loadContagemDeInscricoes!("org-1", "ptr-1", ["c-1", "c-2"]);

    expect(count.get("c-1")).toBe(1500);
    expect(count.get("c-2")).toBe(3);
    expect(queriesLocal()).toBe(2);
  });

  it("incomplete pages stop without extra queries", async () => {
    const { admin, consultas: queriesLocal2 } = fakeAdmin([{ contact_id: "c-1" }]);
    const countLocal = await createSupabaseSilenceSweepDb(admin).loadContagemDeInscricoes!("org-1", "ptr-1", ["c-1"]);
    expect(countLocal.get("c-1")).toBe(1);
    expect(queriesLocal2()).toBe(1);
  });
});
