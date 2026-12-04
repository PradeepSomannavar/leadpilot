import { describe, expect, it } from "vitest";

import { filtrarEtiquetas } from "./filtrar-etiquetas";

const TAGS = ["Promoção", "vip", "Objeção de preço", "Cliente novo"];

describe("Pipeline: \"promocao\" suggests \"Promoção\" (#4166)", () => {
  it("existing accented tag is still suggested without accent", () => {
    expect(filtrarEtiquetas(TAGS, "promocao")).toEqual(["Promoção"]);
  });

  it("uppercase without accent also matches", () => {
    expect(filtrarEtiquetas(TAGS, "PROMOCAO")).toEqual(["Promoção"]);
  });

  it("typing the accent gives the same result", () => {
    expect(filtrarEtiquetas(TAGS, "promoção")).toEqual(["Promoção"]);
  });

  it("finds accented tag in the middle of a word", () => {
    expect(filtrarEtiquetas(TAGS, "objecao")).toEqual(["Objeção de preço"]);
  });

  it("unknown term suggests nothing", () => {
    expect(filtrarEtiquetas(TAGS, "inverno")).toEqual([]);
  });

  it("empty term returns entire list with same reference", () => {
    expect(filtrarEtiquetas(TAGS, "")).toBe(TAGS);
    expect(filtrarEtiquetas(TAGS, "  ")).toBe(TAGS);
  });
});
