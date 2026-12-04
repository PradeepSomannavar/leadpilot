import { describe, expect, it } from "vitest";

import type { LinhaDeCatalogo } from "@/lib/ai/catalogo/openrouter";
import {
  CatalogoSuspeitoError,
  planejarSincronizacao,
  type ModeloExistente,
} from "@/lib/ai/catalogo/sincronizar";

const row = (model_id: string): LinhaDeCatalogo => ({
  provider: "openrouter",
  model_id,
  display_name: model_id,
  description: null,
  context_window: null,
  input_price_per_million_cents: 10,
  output_price_per_million_cents: 20,
  supports_tools: true,
  supports_vision: false,
  source: "openrouter",
});

const existing = (model_id: string, deprecated = false): ModeloExistente => ({
  model_id,
  deprecated_at: deprecated ? "2026-01-01T00:00:00Z" : null,
});

describe("the normal way", () => {
  it("records everything that came from the origin", () => {
    const p = planejarSincronizacao([row("a"), row("b")], [existing("a")]);
    expect(p.paraGravar.map((l) => l.model_id)).toEqual(["a", "b"]);
  });

  it("depreciates what has disappeared from the origin", () => {
    const p = planejarSincronizacao([row("a"), row("b")], [existing("a"), existing("b"), existing("c")]);
    expect(p.paraDepreciar).toEqual(["c"]);
  });

  it("resurrect what has returned", () => {
    const p = planejarSincronizacao([row("a"), row("c")], [existing("a"), existing("c", true)]);
    expect(p.paraRessuscitar).toEqual(["c"]);
    expect(p.paraDepreciar).toEqual([]);
  });

  it("does not depreciate those who were already depreciated and remain outside", () => {


    const p = planejarSincronizacao([row("a")], [existing("a"), existing("z", true)]);
    expect(p.paraDepreciar).toEqual([]);
    expect(p.paraRessuscitar).toEqual([]);
  });
});

describe("the health floor", () => {
  it("refuses the round when the origin returns much less than the known", () => {
    const inDatabase = Array.from({ length: 400 }, (_, i) => existing(`m${i}`));
    expect(() => planejarSincronizacao([row("m0"), row("m1")], inDatabase)).toThrow(
      CatalogoSuspeitoError,
    );
  });

  it("the error message says BOTH numbers", () => {


    const inDatabase = Array.from({ length: 100 }, (_, i) => existing(`m${i}`));
    try {
      planejarSincronizacao([row("m0")], inDatabase);
      expect.unreachable("deveria ter recusado");
    } catch (e) {
      expect(String((e as Error).message)).toContain("the source returned 1 models against 100 already known — below the floor of 50%; round aborted so as not to deprecate the catalog in bulk");
      expect(String((e as Error).message)).toContain("100");
    }
  });

  it("accepts reduction INSIDE the floor — catalog actually shrinks sometimes", () => {


    const inDatabase = Array.from({ length: 10 }, (_, i) => existing(`m${i}`));
    const ofOrigin = Array.from({ length: 6 }, (_, i) => row(`m${i}`));
    const p = planejarSincronizacao(ofOrigin, inDatabase);
    expect(p.paraDepreciar.sort()).toEqual(["m6", "m7", "m8", "m9"]);
  });

  it("the FIRST execution starts from zero and is never rejected", () => {
    expect(() => planejarSincronizacao([row("a")], [])).not.toThrow();
  });

  it("the floor only counts ASSETS, not depreciated ones", () => {


    const inDatabase = [
      ...Array.from({ length: 400 }, (_, i) => existing(`velho${i}`, true)),
      existing("a"),
      existing("b"),
      existing("c"),
    ];
    expect(() => planejarSincronizacao([row("a"), row("b")], inDatabase)).not.toThrow();
  });

  it("empty source with full catalog is always rejected", () => {

    const inDatabase = Array.from({ length: 10 }, (_, i) => existing(`m${i}`));
    expect(() => planejarSincronizacao([], inDatabase)).toThrow(CatalogoSuspeitoError);
  });
});

describe("the plan never says to be deleted", () => {
  it("there is no path that produces DELETE", () => {
    const p = planejarSincronizacao([row("a")], [existing("b")]);
    expect(Object.keys(p).sort()).toEqual(["paraDepreciar", "paraGravar", "paraRessuscitar"]);
  });
});
