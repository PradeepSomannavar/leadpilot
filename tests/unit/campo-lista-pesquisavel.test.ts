import { describe, expect, it } from "vitest";

import { pipelineFields } from "@/lib/leads/campos-do-funil";
import {
  searchOptions,
  exportCsvOptions,
  importCsvOptions,
  normalizeForSearch,
  fieldOptions,
  validateSearchableValue,
  canonicalValue,
  type SearchableOption,
} from "@/lib/leads/campos-pesquisaveis";
import { customFieldSchema } from "@/lib/schemas/settings";


const DESTINATIONS: SearchableOption[] = [
  { value: "maceio-al", label: "Maceió (AL)", aliases: ["maceio", "mcz"] },
  { value: "gramado-rs", label: "Gramado (RS)" },
  { value: "nova-york", label: "New York", aliases: ["New York", "NY", "NYC"] },
];

describe("(a) the type writes and reads the standardized value", () => {
  it("the `searchable_select` definition survives the round-trip of the schema and funnel reading", () => {
    const definition = {
      key: "destino",
      label: "Destino",
      type: "searchable_select",
      allow_new: false,
      options: [
        { value: "maceio-al", label: "Maceió (AL)", aliases: ["maceio", "mcz"] },
        { value: "gramado-rs", label: "Gramado (RS)" },
      ],
    };
    const parsed = customFieldSchema.safeParse(definition);
    expect(parsed.success).toBe(true);
    if (!parsed.success) return;


    expect(parsed.data.options?.[0]?.aliases).toEqual(["maceio", "mcz"]);
    expect(parsed.data.allow_new).toBe(false);


    const read = pipelineFields({ fields: [definition] });
    expect(read).toHaveLength(1);
    expect(read[0]?.type).toBe("searchable_select");
    expect(read[0]?.options?.[0]?.aliases).toEqual(["maceio", "mcz"]);
  });

  it("writes the canonical `value`, not the typed text", () => {

    expect(canonicalValue(DESTINATIONS, "maceio")).toBe("maceio-al");
    expect(canonicalValue(DESTINATIONS, "MACEIÓ")).toBe("maceio-al");
    expect(canonicalValue(DESTINATIONS, "Maceio")).toBe("maceio-al");

    expect(canonicalValue(DESTINATIONS, "ny")).toBe("nova-york");
    expect(canonicalValue(DESTINATIONS, " new  york ")).toBe("nova-york");

    expect(canonicalValue(DESTINATIONS, "Paris")).toBeNull();
  });
});

describe("(b) value outside the list is rejected — the policy chosen", () => {
  const field = customFieldSchema.parse({
    key: "destino",
    label: "Destino",
    type: "searchable_select",
    options: DESTINATIONS,
  });

  it("REFUSE (`fora_da_lista`) the value that does not match and does not have `allow_new`", () => {
    const r = validateSearchableValue(field, "Paris");
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.motivo).toBe("fora_da_lista");
  });

  it("normalizes the matching value — records the canonical, not the typed spelling", () => {
    const r = validateSearchableValue(field, "maceió");
    expect(r).toEqual({ ok: true, valor: "maceio-al" });
  });

  it("with `allow_new` on, accepts the new trimmed value", () => {
    const withNew = { ...field, allow_new: true };
    const r = validateSearchableValue(withNew, "  Paris  ");
    expect(r).toEqual({ ok: true, valor: "Paris" });
  });

  it("empty is never refused — clear is valid writing", () => {
    expect(validateSearchableValue(field, "")).toEqual({ ok: true, valor: "" });
    expect(validateSearchableValue(field, null)).toEqual({ ok: true, valor: null });
    expect(validateSearchableValue(field, undefined)).toEqual({ ok: true, valor: undefined });
  });

  it("DOES NOT change behavior of any kind that already exists", () => {
    const text = customFieldSchema.parse({ key: "obs", label: "Obs", type: "text" });

    expect(validateSearchableValue(text, "qualquer coisa")).toEqual({
      ok: true,
      valor: "qualquer coisa",
    });
  });
});

describe("(c) the search by prefix finds the right option", () => {
  it("ignore case, accent and space", () => {
    const achados = searchOptions(DESTINATIONS, "mace");
    expect(achados.map((o) => o.value)).toContain("maceio-al");
    expect(searchOptions(DESTINATIONS, "MACEIÓ").map((o) => o.value)).toContain("maceio-al");
    expect(searchOptions(DESTINATIONS, "gramado").map((o) => o.value)).toContain("gramado-rs");
    expect(searchOptions(DESTINATIONS, "new york").map((o) => o.value)).toContain("nova-york");
  });

  it("find it by NAME", () => {
    expect(searchOptions(DESTINATIONS, "nyc").map((o) => o.value)).toContain("nova-york");
    expect(searchOptions(DESTINATIONS, "mcz").map((o) => o.value)).toContain("maceio-al");
  });

  it("put the prefix before 'contains' and respect the limit", () => {
    const list: SearchableOption[] = [
      { value: "x", label: "Alagoas — Maceió" },
      { value: "maceio-al", label: "Maceió (AL)" },
    ];
    const achados = searchOptions(list, "mace");
    expect(achados[0]?.value).toBe("maceio-al");
    expect(searchOptions(list, "mace", 1)).toHaveLength(1);
  });

  it("empty term returns the beginning of the list (autocomplete opens with something)", () => {
    expect(searchOptions(DESTINATIONS, "").length).toBe(DESTINATIONS.length);
  });
});

describe("(d) import creates the options in batch without duplicating", () => {
  it("reads `value,label,apelidos` and adds to existing list", () => {
    const r = importCsvOptions(
      [{ value: "maceio-al", label: "Maceió (AL)" }],
      [
        "value,label,aliases",
        "gramado-rs,Gramado (RS)",
        "nova-york,Nova York,New York;NY;NYC",
      ].join("\n"),
    );
    expect(r.adicionadas.map((o) => o.value)).toEqual(["gramado-rs", "nova-york"]);
    expect(r.opcoes.map((o) => o.value)).toEqual(["maceio-al", "gramado-rs", "nova-york"]);
    expect(r.opcoes.find((o) => o.value === "nova-york")?.aliases).toEqual([
      "New York",
      "NY",
      "NYC",
    ]);
    expect(r.ignoradas).toEqual([]);
  });

  it("DOES NOT duplicate: neither what already exists, nor repetition within the file itself", () => {
    const r = importCsvOptions(
      [{ value: "maceio-al", label: "Maceió (AL)" }],
      ["Maceió (AL)", "maceio-al", "GRAMA"].join("\n"),
    );

    expect(r.adicionadas.map((o) => o.value)).toEqual(["GRAMA"]);
    expect(r.ignoradas).toEqual(["Maceió (AL)", "maceio-al"]);
  });

  it("empty label falls into value; blank lines disappear", () => {
    const r = importCsvOptions([], "salvador, \n\n   \nrecife");
    expect(r.opcoes).toEqual([
      { value: "salvador", label: "salvador" },
      { value: "recife", label: "recife" },
    ]);
  });
});

describe("normalization (basis of everything)", () => {
  it("collapses box, accent and space", () => {
    expect(normalizeForSearch("  MACEIÓ  ")).toBe("maceio");
    expect(normalizeForSearch("Nova   York")).toBe("nova york");
    expect(normalizeForSearch("Action")).toBe("action");
  });

  it("`opcoesDoCampo` only reads what the field has", () => {
    expect(fieldOptions({ options: undefined })).toEqual([]);
    expect(fieldOptions({ options: [{ value: "a", label: "A" }] })[0]).toEqual({
      value: "a",
      label: "A",
    });
  });
});

describe("(e) CSV export closes the cycle with import", () => {
  it("writes `value,label,apelidos` with the header that the import skips", () => {
    const csv = exportCsvOptions(DESTINATIONS);
    const rows = csv.split("\n");
    expect(rows[0]).toBe("value,label,apelidos");
    expect(rows[1]).toBe("maceio-al,Maceió (AL),maceio;mcz");
    expect(rows[2]).toBe("gramado-rs,Gramado (RS),");

    expect(rows).toHaveLength(DESTINATIONS.length + 2);
  });

  it("what comes out COMES BACK through import: same `value`s, labels and nicknames, without duplication", () => {
    const csv = exportCsvOptions(DESTINATIONS);
    const r = importCsvOptions([], csv);
    expect(r.ignoradas).toEqual([]);
    expect(r.adicionadas).toEqual(DESTINATIONS);
    expect(r.opcoes).toEqual(DESTINATIONS);


    const ofNew = importCsvOptions(DESTINATIONS, csv);
    expect(ofNew.adicionadas).toEqual([]);
    expect(ofNew.opcoes).toEqual(DESTINATIONS);
  });

  it("empty list exports just the header — the file remains a valid CSV", () => {
    expect(exportCsvOptions([])).toBe("value,label,apelidos\n");
  });
});

describe("(f) multimode writes a LIST of canonical values (#3182)", () => {
  const FORNECEDORES = customFieldSchema.parse({
    key: "fornecedores",
    label: "Fornecedores",
    type: "searchable_select",
    multiple: true,
    options: [
      { value: "consolidadora-a", label: "Consolidadora A", aliases: ["consol a"] },
      { value: "operadora-b", label: "Operadora B", aliases: ["B"] },
      { value: "seguradora-c", label: "Seguradora C" },
    ],
  });

  it("schema and funnel reading DO NOT discard `multiple`", () => {
    expect(FORNECEDORES.multiple).toBe(true);
    const read = pipelineFields({ fields: [FORNECEDORES] });
    expect(read[0]?.multiple).toBe(true);
  });

  it("canonicalizes ITEM TO ITEM and returns the list of canonical `value`", () => {

    expect(validateSearchableValue(FORNECEDORES, ["Consolidadora A", "b"])).toEqual({
      ok: true,
      valor: ["consolidadora-a", "operadora-b"],
    });
  });

  it("refuses to write for ONE item that does not match, without `allow_new`", () => {
    const r = validateSearchableValue(FORNECEDORES, ["consolidadora-a", "Fornecedor X"]);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.motivo).toBe("fora_da_lista");
  });

  it("with `allow_new`, the new item is trimmed — and only it", () => {
    const withNew = { ...FORNECEDORES, allow_new: true };
    expect(validateSearchableValue(withNew, ["Consolidadora A", "  Fornecedor X  "])).toEqual({
      ok: true,
      valor: ["consolidadora-a", "Fornecedor X"],
    });
  });

  it("two spellings of the SAME option become a single item (the list is canonical)", () => {
    expect(validateSearchableValue(FORNECEDORES, ["Consolidadora A", "consolidadora-a"])).toEqual({
      ok: true,
      valor: ["consolidadora-a"],
    });
  });

  it("empty list and `null` are never rejected — clear is valid writing", () => {
    expect(validateSearchableValue(FORNECEDORES, [])).toEqual({ ok: true, valor: [] });
    expect(validateSearchableValue(FORNECEDORES, null)).toEqual({ ok: true, valor: null });
    expect(validateSearchableValue(FORNECEDORES, undefined)).toEqual({
      ok: true,
      valor: undefined,
    });
  });

  it("without `multiple`, the type remains single-valued: array remains rejected", () => {
    const unique = customFieldSchema.parse({
      key: "fornecedor",
      label: "Supplier",
      type: "searchable_select",
      options: [{ value: "consolidadora-a", label: "Consolidadora A" }],
    });
    const r = validateSearchableValue(unique, ["consolidadora-a"]);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.motivo).toBe("fora_da_lista");
  });
});
