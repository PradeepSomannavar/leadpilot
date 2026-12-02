import { describe, expect, it } from "vitest";

import { LEADS_POR_REQUISICAO, intervaloDaColuna, lotesDeIds } from "@/lib/kanban/selecao";

describe("lotsDeIds — breaks the selection at the ceiling that the route accepts", () => {
  it("keeps a small selection in one batch", () => {
    expect(lotesDeIds(["a", "b", "c"])).toEqual([["a", "b", "c"]]);
  });

  it("doesn't break exactly on the ceiling", () => {
    const ids = Array.from({ length: LEADS_POR_REQUISICAO }, (_, i) => `id-${i}`);
    expect(lotesDeIds(ids)).toHaveLength(1);
  });

  it("breaks above the ceiling without losing or duplicating ID", () => {
    const ids = Array.from({ length: 123 }, (_, i) => `id-${i}`);
    const batches = lotesDeIds(ids);
    expect(batches).toHaveLength(3);
    expect(batches.every((l) => l.length <= LEADS_POR_REQUISICAO)).toBe(true);
    expect(batches.flat()).toEqual(ids);
  });

  it("empty selection does not generate any batch (no route call)", () => {
    expect(lotesDeIds([])).toEqual([]);
  });
});

describe("columnrange — shift+click", () => {
  const column = ["a", "b", "c", "d", "e"];

  it("takes the section between anchor and target, including", () => {
    expect(intervaloDaColuna(column, "b", "d")).toEqual(["b", "c", "d"]);
  });

  it("bottom to top returns the SAME chunk, non-empty", () => {
    expect(intervaloDaColuna(column, "d", "b")).toEqual(["b", "c", "d"]);
  });

  it("without anchor selects only the target", () => {
    expect(intervaloDaColuna(column, null, "c")).toEqual(["c"]);
  });

  it("anchor that left the column (filter, card moved) lands on the target, not on undefined", () => {
    expect(intervaloDaColuna(column, "sumiu", "c")).toEqual(["c"]);
  });

  it("target outside column does not select anything", () => {
    expect(intervaloDaColuna(column, "a", "sumiu")).toEqual([]);
  });

  it("anchor equal to target returns only one id", () => {
    expect(intervaloDaColuna(column, "c", "c")).toEqual(["c"]);
  });
});
