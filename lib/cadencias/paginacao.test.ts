import { describe, expect, it } from "vitest";
import { codificarPagina, lerPagina, paginaSchema } from "./paginacao";
describe("cadence cursors", () => {
  it("preserves instant and ID tie-breaker without arbitrary grammar", () => {
    const id = "ca173800-0000-4000-8000-000000000002"; const instant = "2026-10-26T12:30:01.123+00:00";
    expect(lerPagina(codificarPagina(instant, id))).toEqual({ instante: instant, id });
    for (const target of [{ instante: `${instant},status.eq.ativa`, id }, { instante: instant, id: `${id}),id.not.is.null` }, { instante: "ontem", id }]) {
      expect(lerPagina(Buffer.from(JSON.stringify(target)).toString("base64url"))).toBeNull();
    }
    expect(lerPagina("invalido")).toBeNull();
  });
  it("rejects invalid limits and unbounded cursors", () => {
    for (const limit of ["-1", "2.5", "201", "abc"]) expect(paginaSchema.safeParse({ limit }).success).toBe(false);
    expect(paginaSchema.parse({})).toEqual({ limit: 50 });
    expect(paginaSchema.safeParse({ cursor: "x".repeat(1001) }).success).toBe(false);
  });
});
