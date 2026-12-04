import { describe, expect, it } from "vitest";

import { limitarCampos } from "@/lib/webhooks/captacao";

const CEILING = 2000;
const enorme = "x".repeat(CEILING + 500);

describe("limitFields — the ceiling applies to all values", () => {
  it("long string is cut, with the `…` visible", () => {
    const r = limitarCampos({ obs: enorme });
    expect(typeof r.obs).toBe("string");
    expect((r.obs as string).length).toBe(CEILING + 1);
    expect((r.obs as string).endsWith("…")).toBe(true);
  });

  it("Large ARRAY is cut — it was the hole: it went in whole", () => {
    const r = limitarCampos({ carrinho: Array.from({ length: 400 }, (_, i) => ({ sku: `item-${i}` })) });


    expect(typeof r.carrinho).toBe("string");
    expect((r.carrinho as string).length).toBe(CEILING + 1);
    expect((r.carrinho as string).endsWith("…")).toBe(true);
  });

  it("Large OBJECT is cut", () => {
    const gordo: Record<string, string> = {};
    for (let i = 0; i < 200; i += 1) gordo[`campo${i}`] = "valor razoavelmente longo aqui";
    const r = limitarCampos({ endereco: gordo });
    expect(typeof r.endereco).toBe("string");
    expect((r.endereco as string).length).toBe(CEILING + 1);
  });

  it("circular reference does not bring down the entire capture", () => {
    const circular: Record<string, unknown> = { nome: "ana" };
    circular.self = circular;
    expect(() => limitarCampos({ payload: circular })).not.toThrow();
    expect(limitarCampos({ payload: circular }).payload).toBe("[non-serializable value]");
  });

  it("CONTROL: small value passes INTACT, with the original type", () => {


    const r = limitarCampos({ nome: "ana", idade: 33, ativo: true, tags: ["a", "b"], nada: null });
    expect(r.nome).toBe("ana");
    expect(r.idade).toBe(33);
    expect(r.ativo).toBe(true);
    expect(r.tags).toEqual(["a", "b"]);
    expect(r.nada).toBeNull();
  });

  it("CONTROL: the ceiling of 60 fields remains valid", () => {
    const many: Record<string, string> = {};
    for (let i = 0; i < 120; i += 1) many[`c${i}`] = "v";
    expect(Object.keys(limitarCampos(many)).length).toBe(60);
  });
});
