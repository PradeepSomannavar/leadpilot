import { describe, expect, it } from "vitest";

import { LEADS_PER_REQUEST, columnRange, idBatches } from "@/lib/kanban/selection";

describe("lotsDeIds — breaks the selection at the ceiling that the route accepts", () => {
  it("keeps a small selection in one batch", () => {
    expect(idBatches(["a", "b", "c"])).toEqual([["a", "b", "c"]]);
  });

  it("doesn't break exactly on the ceiling", () => {
    const ids = Array.from({ length: LEADS_PER_REQUEST }, (_, i) => `id-${i}`);
    expect(idBatches(ids)).toHaveLength(1);
  });

  it("breaks above the ceiling without losing or duplicating ID", () => {
    const ids = Array.from({ length: 123 }, (_, i) => `id-${i}`);
    const batches = idBatches(ids);
    expect(batches).toHaveLength(3);
    expect(batches.every((l) => l.length <= LEADS_PER_REQUEST)).toBe(true);
    expect(batches.flat()).toEqual(ids);
  });

  it("empty selection does not generate any batch (no route call)", () => {
    expect(idBatches([])).toEqual([]);
  });
});

describe("columnrange — shift+click", () => {
  const column = ["a", "b", "c", "d", "e"];

  it("takes the section between anchor and target, including", () => {
    expect(columnRange(column, "b", "d")).toEqual(["b", "c", "d"]);
  });

  it("bottom to top returns the SAME chunk, non-empty", () => {
    expect(columnRange(column, "d", "b")).toEqual(["b", "c", "d"]);
  });

  it("without anchor selects only the target", () => {
    expect(columnRange(column, null, "c")).toEqual(["c"]);
  });

  it("anchor that left the column (filter, card moved) lands on the target, not on undefined", () => {
    expect(columnRange(column, "sumiu", "c")).toEqual(["c"]);
  });

  it("target outside column does not select anything", () => {
    expect(columnRange(column, "a", "sumiu")).toEqual([]);
  });

  it("anchor equal to target returns only one id", () => {
    expect(columnRange(column, "c", "c")).toEqual(["c"]);
  });
});
