import { describe, expect, it } from "vitest";

import { midpoint } from "./fractional-indexing";
import { posicaoNoFimDaEtapa, proximoNaEtapaInteira } from "./vizinho-na-etapa";

type Card = { id: string; position_in_stage: number };

const card = (id: string, pos: number): Card => ({ id, position_in_stage: pos });

const DRAGGED = "d";

describe("proximoNaEtapaInteira", () => {
  it("without board cache returns lower visible neighbor (previous after)", () => {
    const below = card("b", 2000);
    expect(proximoNaEtapaInteira(card("a", 1000), below, null, DRAGGED)).toBe(below);
  });

  it("upper card outside cache returns lower visible card, never a new position", () => {
    const below = card("b", 2000);


    expect(proximoNaEtapaInteira(card("sumiu", 1000), below, [below], DRAGGED)).toBe(below);
  });

  it("drop at top returns first card in entire stage, hidden or not", () => {
    const first = card("oculto", 500);
    const visible = card("a", 1000);
    expect(proximoNaEtapaInteira(null, visible, [first, visible], DRAGGED)).toBe(first);
  });

  it("at end returns next card in entire stage after upper card", () => {
    const above = card("a", 1000);
    const hidden = card("b", 2000);
    expect(proximoNaEtapaInteira(above, null, [above, hidden], DRAGGED)).toBe(hidden);
    expect(midpoint(above.position_in_stage, hidden.position_in_stage)).toBe(1500);
  });

  it("between two visible cards returns hidden MIDDLE card, not lower visible one", () => {


    const above = card("a", 1000);
    const hidden = card("b", 2000);
    const visible = card("c", 3000);
    const returned = proximoNaEtapaInteira(above, visible, [above, hidden, visible], DRAGGED);
    expect(returned).toBe(hidden);
    expect(midpoint(above.position_in_stage, hidden.position_in_stage)).toBe(1500);
  });

  it("hidden card TIED with upper card is skipped: stored tie does not become NaN", () => {
    const above = card("a", 1000);
    const tied = card("empatado", 1000);
    const visible = card("b", 2000);
    const returned = proximoNaEtapaInteira(above, visible, [above, tied, visible], DRAGGED);
    expect(returned).toBe(visible);
    expect(midpoint(above.position_in_stage, visible.position_in_stage)).toBe(1500);
  });

  it("tie between VISIBLE cards still cancels: returns lower card and midpoint gives NaN", () => {
    const above = card("a", 1000);
    const visibleTied = card("b", 1000);
    const returned = proximoNaEtapaInteira(
      above,
      visibleTied,
      [above, visibleTied],
      DRAGGED,
    );
    expect(returned).toBe(visibleTied);
    expect(midpoint(above.position_in_stage, visibleTied.position_in_stage)).toBeNaN();
  });

  it("dragged card is excluded so its own neighbor does not become destination", () => {
    const above = card("a", 1000);
    const dragged = card(DRAGGED, 1500);
    expect(proximoNaEtapaInteira(above, null, [above, dragged], DRAGGED)).toBeNull();
  });

  it("stage without other cards returns null (midpoint(null, null) = 1000, as always)", () => {
    expect(proximoNaEtapaInteira(null, null, [card(DRAGGED, 1000)], DRAGGED)).toBeNull();
    expect(midpoint(null, null)).toBe(1000);
  });

  it("does not reorder cache list: entire stage retains its order", () => {
    const stage = [card("b", 2000), card("a", 1000), card("c", 3000)];
    const before = stage.map((l) => l.id);
    proximoNaEtapaInteira(card("a", 1000), null, stage, DRAGGED);
    expect(stage.map((l) => l.id)).toEqual(before);
  });
});

describe("posicaoNoFimDaEtapa", () => {
  it("empty stage: 1000, first arrival position", () => {
    expect(posicaoNoFimDaEtapa([], DRAGGED)).toBe(1000);
  });

  it("after LAST card in entire stage, even if unsorted", () => {
    expect(posicaoNoFimDaEtapa([card("c", 3000), card("a", 1000), card("b", 5000)], DRAGGED)).toBe(6000);
  });

  it("excludes self: moving to a stage where already last does not push it", () => {
    expect(posicaoNoFimDaEtapa([card("a", 1000), card(DRAGGED, 9000)], DRAGGED)).toBe(2000);
  });
});
