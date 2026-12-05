import { describe, expect, it } from "vitest";
import { hasNewCatalogVersion } from "./versao-nova-catalogo";

describe("temVersaoNovaNoCatalogo", () => {
  it("cópia da versão atual do catálogo não é avisada", () => {
    expect(hasNewCatalogVersion("ver-plat-1", "ver-plat-1")).toBe(false);
  });
  it("cópia de versão anterior à atual do catálogo é avisada", () => {
    expect(hasNewCatalogVersion("ver-plat-1", "ver-plat-2")).toBe(true);
  });
  it("skill sem origem no catálogo (.zip ou criada na org) nunca é avisada", () => {
    expect(hasNewCatalogVersion(null, "ver-plat-2")).toBe(false);
    expect(hasNewCatalogVersion(undefined, "ver-plat-2")).toBe(false);
  });
  it("skill que saiu do catálogo não é avisada", () => {
    expect(hasNewCatalogVersion("ver-plat-1", undefined)).toBe(false);
  });
});
