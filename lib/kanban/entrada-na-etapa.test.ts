import { describe, expect, it } from "vitest";

import { compararNaEtapa, posicaoDeEntradaNaEtapa, posicaoNoTopoDaEtapa } from "./entrada-na-etapa";

describe("posicaoDeEntradaNaEtapa", () => {
  it("empty stage keeps usual midpoint: 1000 (column DEFAULT)", () => {
    expect(posicaoDeEntradaNaEtapa(null)).toBe(1000);
  });

  it("enters ABOVE first card by one full step", () => {
    expect(posicaoDeEntradaNaEtapa(1000)).toBe(0);
    expect(posicaoDeEntradaNaEtapa(0)).toBe(-1000);
    expect(posicaoDeEntradaNaEtapa(500)).toBe(-500);
  });

  it("two sequential arrivals never tie and second is above", () => {

    const stage = [
      { id: "a", position_in_stage: 1000 },
      { id: "b", position_in_stage: 2000 },
      { id: "c", position_in_stage: 3000 },
    ];
    const first = () => Math.min(...stage.map((l) => l.position_in_stage));

    const newArrival1 = { id: "novo-1", position_in_stage: posicaoDeEntradaNaEtapa(first()) };
    stage.push(newArrival1);
    const newArrival2 = { id: "novo-2", position_in_stage: posicaoDeEntradaNaEtapa(first()) };
    stage.push(newArrival2);

    expect(new Set(stage.map((l) => l.position_in_stage)).size).toBe(stage.length);
    expect(stage.sort(compararNaEtapa).map((l) => l.id)).toEqual([
      "novo-2",
      "novo-1",
      "a",
      "b",
      "c",
    ]);
  });
});

describe("compararNaEtapa", () => {
  it("sorts by position", () => {
    const letters = [
      { id: "c", position_in_stage: 3000 },
      { id: "a", position_in_stage: 1000 },
      { id: "b", position_in_stage: 2000 },
    ];
    expect(letters.sort(compararNaEtapa).map((l) => l.id)).toEqual(["a", "b", "c"]);
  });

  it("TIES break by id: arrival order does not affect ordering", () => {
    const one = [
      { id: "zzz", position_in_stage: 1000 },
      { id: "aaa", position_in_stage: 1000 },
      { id: "mmm", position_in_stage: 2000 },
    ];
    const other = [
      { id: "mmm", position_in_stage: 2000 },
      { id: "aaa", position_in_stage: 1000 },
      { id: "zzz", position_in_stage: 1000 },
    ];
    const expected = ["aaa", "zzz", "mmm"];
    expect(one.sort(compararNaEtapa).map((l) => l.id)).toEqual(expected);
    expect(other.sort(compararNaEtapa).map((l) => l.id)).toEqual(expected);
  });
});

describe("posicaoNoTopoDaEtapa", () => {
  const card = (id: string, position_in_stage: number) => ({ id, position_in_stage });

  it("empty stage: 1000", () => {
    expect(posicaoNoTopoDaEtapa([], "movido")).toBe(1000);
  });

  it("enters above MINIMUM across entire unsorted stage", () => {
    expect(posicaoNoTopoDaEtapa([card("c", 3000), card("a", 1000), card("b", 5000)], "movido")).toBe(0);
  });

  it("ignores the card itself", () => {
    expect(posicaoNoTopoDaEtapa([card("movido", -9000), card("a", 1000)], "movido")).toBe(0);
  });
});
