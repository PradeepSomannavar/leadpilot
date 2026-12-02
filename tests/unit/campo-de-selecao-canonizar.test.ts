import { describe, expect, it } from "vitest";

import { canonizarCamposDoFunil, canonizarValorDoCampo } from "@/lib/leads/campos-pesquisaveis";

const STATES = [
  { value: "sp", label: "São Paulo", aliases: ["SP", "Sampa"] },
  { value: "rj", label: "Rio de Janeiro, RJ" },
  { value: "mg", label: "Minas Gerais" },
];

const SELECT = { type: "select" as const, options: STATES };
const MULTI = { type: "multiselect" as const, options: STATES };
const SEARCHABLE = { type: "searchable_select" as const, options: STATES };

describe("canonizarValorDoCampo — select", () => {
  it("match by label without box, accent or extra space and return the `value`", () => {
    expect(canonizarValorDoCampo(SELECT, "sao paulo")).toEqual({ ok: true, valor: "sp" });
    expect(canonizarValorDoCampo(SELECT, "  SÃO   PAULO ")).toEqual({ ok: true, valor: "sp" });
  });

  it("home by surname and by oneself `value`", () => {
    expect(canonizarValorDoCampo(SELECT, "Sampa")).toEqual({ ok: true, valor: "sp" });
    expect(canonizarValorDoCampo(SELECT, "MG")).toEqual({ ok: true, valor: "mg" });
  });

  it("does not separate by commas: the entire label is the option", () => {
    expect(canonizarValorDoCampo(SELECT, "rio de janeiro, rj")).toEqual({ ok: true, valor: "rj" });
  });

  it("off the list: refuses and says which item did not match", () => {
    expect(canonizarValorDoCampo(SELECT, "Bahia")).toEqual({
      ok: false,
      motivo: "fora_da_lista",
      item: "Bahia",
    });


    expect(canonizarValorDoCampo(SELECT, "  Bahia  ")).toMatchObject({ item: "Bahia" });
  });

  it("empty is never refused — clearing the field is valid writing", () => {
    expect(canonizarValorDoCampo(SELECT, "")).toEqual({ ok: true, valor: "" });
    expect(canonizarValorDoCampo(SELECT, "   ")).toEqual({ ok: true, valor: "   " });
    expect(canonizarValorDoCampo(SELECT, null)).toEqual({ ok: true, valor: null });
    expect(canonizarValorDoCampo(SELECT, undefined)).toEqual({ ok: true, valor: undefined });
  });

  it("field without a registered option, there is nothing to check against: go straight through", () => {
    expect(canonizarValorDoCampo({ type: "select" }, "qualquer")).toEqual({
      ok: true,
      valor: "qualquer",
    });
    expect(canonizarValorDoCampo({ type: "select", options: [] }, "qualquer")).toEqual({
      ok: true,
      valor: "qualquer",
    });
  });

  it("types that do NOT store options pass directly, byte by byte", () => {
    expect(canonizarValorDoCampo({ type: "text" }, "sao paulo")).toEqual({
      ok: true,
      valor: "sao paulo",
    });
    expect(canonizarValorDoCampo({ type: "number" }, 12)).toEqual({ ok: true, valor: 12 });
  });

  it("`allow_new` remains exclusive to the searchable list: in `select` the list is closed", () => {
    const withValvula = { ...SELECT, allow_new: true };
    expect(canonizarValorDoCampo(withValvula, "Bahia")).toEqual({
      ok: false,
      motivo: "fora_da_lista",
      item: "Bahia",
    });
  });
});

describe("canonizarValorDoCampo — multiselect", () => {
  it("text separated by comma becomes the list of `value`, without repetition", () => {
    expect(canonizarValorDoCampo(MULTI, "minas gerais, sao paulo")).toEqual({
      ok: true,
      valor: ["mg", "sp"],
    });
    expect(canonizarValorDoCampo(MULTI, "São Paulo, sampa, SP")).toEqual({
      ok: true,
      valor: ["sp"],
    });
  });

  it("real list is judged item by item", () => {
    expect(canonizarValorDoCampo(MULTI, ["minas gerais", "MG"])).toEqual({
      ok: true,
      valor: ["mg"],
    });
  });

  it("the WHOLE text is already an option, the comma in the label does not separate", () => {
    expect(canonizarValorDoCampo(MULTI, "Rio de Janeiro, RJ")).toEqual({
      ok: true,
      valor: ["rj"],
    });
  });

  it("Declared LIMIT: label WITH comma plus a second item cannot be guessed — refusal", () => {
    expect(canonizarValorDoCampo(MULTI, "rio de janeiro, rj, minas gerais")).toEqual({
      ok: false,
      motivo: "fora_da_lista",
      item: "rio de janeiro",
    });
  });

  it("an item outside the list refuses the ENTIRE write (does not write half)", () => {
    expect(canonizarValorDoCampo(MULTI, "minas gerais, Bahia")).toEqual({
      ok: false,
      motivo: "fora_da_lista",
      item: "Bahia",
    });
  });

  it("empty is empty list; absent remains absent", () => {
    expect(canonizarValorDoCampo(MULTI, "")).toEqual({ ok: true, valor: [] });
    expect(canonizarValorDoCampo(MULTI, [])).toEqual({ ok: true, valor: [] });
    expect(canonizarValorDoCampo(MULTI, null)).toEqual({ ok: true, valor: null });
  });
});

describe("canonicalizeFieldValue — the searchable list does not change (control)", () => {
  it("single value: same verdict as before", () => {
    expect(canonizarValorDoCampo(SEARCHABLE, "sao paulo")).toEqual({ ok: true, valor: "sp" });
    expect(canonizarValorDoCampo(SEARCHABLE, "Bahia")).toEqual({
      ok: false,
      motivo: "fora_da_lista",
      item: "Bahia",
    });
  });

  it("with `allow_new`, the new value is trimmed", () => {
    expect(canonizarValorDoCampo({ ...SEARCHABLE, allow_new: true }, "  Bahia  ")).toEqual({
      ok: true,
      valor: "Bahia",
    });
  });

  it("with `multiple`, the list is canonical", () => {
    expect(canonizarValorDoCampo({ ...SEARCHABLE, multiple: true }, "sao paulo,minas gerais")).toEqual({
      ok: true,
      valor: ["sp", "mg"],
    });
  });
});

describe("canonizeCamposDoFunil — the cutout that the server applies", () => {
  const DEFS = [
    { key: "estado", type: "select" as const, options: STATES },
    { key: "interesses", type: "multiselect" as const, options: STATES },
    { key: "observacao", type: "text" as const },
  ];

  it("returns ONLY what changes, and what has no definition nor is looked at", () => {
    const { mudados, recusas: refusals } = canonizarCamposDoFunil(DEFS, {
      estado: "sao paulo",
      interesses: "minas gerais, sao paulo",
      observacao: "texto livre",
      campo_que_o_funil_nao_declara: "qualquer coisa",
    });

    expect(refusals).toEqual([]);
    expect(mudados).toEqual({ estado: "sp", interesses: ["mg", "sp"] });
  });

  it("value that is already `value` does not go into `mudados` (nothing to rewrite)", () => {
    const { mudados } = canonizarCamposDoFunil(DEFS, { estado: "sp" });
    expect(mudados).toEqual({});
  });

  it("refusals say field, reason and item — and do not go into `mudados`", () => {
    const { mudados, recusas: refusals } = canonizarCamposDoFunil(DEFS, {
      estado: "Bahia",
      interesses: "MG",
    });

    expect(refusals).toEqual([{ campo: "estado", motivo: "fora_da_lista", valor: "Bahia" }]);
    expect(mudados).toEqual({ interesses: ["mg"] });
  });
});
