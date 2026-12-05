import { describe, expect, it } from "vitest";

import { filterLabels } from "./filtrar-etiquetas";

const TAGS = ["Promoção", "vip", "Objeção de preço", "Cliente novo"];

describe("Pipeline: \"promocao\" suggests \"Promoção\" (#4166)", () => {
  it("existing accented tag is still suggested without accent", () => {
    expect(filterLabels(TAGS, "promocao")).toEqual(["Promoção"]);
  });

  it("uppercase without accent also matches", () => {
    expect(filterLabels(TAGS, "PROMOCAO")).toEqual(["Promoção"]);
  });

  it("typing the accent gives the same result", () => {
    expect(filterLabels(TAGS, "promoção")).toEqual(["Promoção"]);
  });

  it("finds accented tag in the middle of a word", () => {
    expect(filterLabels(TAGS, "objecao")).toEqual(["Objeção de preço"]);
  });

  it("unknown term suggests nothing", () => {
    expect(filterLabels(TAGS, "inverno")).toEqual([]);
  });

  it("empty term returns entire list with same reference", () => {
    expect(filterLabels(TAGS, "")).toBe(TAGS);
    expect(filterLabels(TAGS, "  ")).toBe(TAGS);
  });
});
