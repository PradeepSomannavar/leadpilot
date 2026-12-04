import { describe, expect, it } from "vitest";
import {
  blocoVozVendedor,
  lerPersonalizacao,
  personalizacaoDaOrganizacao,
} from "@/lib/prospecting/personalizar";
import { vocabularioDoNicho } from "@/lib/prospecting/estrategia-site";

describe("personalizar", () => {
  it("reads the slice without ever launching", () => {
    expect(lerPersonalizacao(null)).toEqual({});
    expect(lerPersonalizacao("lixo")).toEqual({});
    expect(lerPersonalizacao({ prospeccao: null })).toEqual({});
    expect(
      lerPersonalizacao({ prospeccao: { vendedor_nome: "Ana", vocabulario: { clinica: "pacientes" } } }),
    ).toEqual({ vendedor_nome: "Ana", vocabulario: { clinica: "pacientes" } });

    expect(lerPersonalizacao({ prospeccao: { outra_coisa: 1 } })).toEqual({});
  });

  it("empty voice does not change the prompt", () => {
    expect(blocoVozVendedor({})).toBe("");
    const block = blocoVozVendedor({ vendedor_nome: "Ana", vendedor_diferencial: "resposta em 1h" });
    expect(block).toContain("Ana");
    expect(block).toContain("1h");
  });

  it("org override beats basemap", () => {
    expect(vocabularioDoNicho("clínica", { clinica: "convênios" })).toBe("convênios");
    expect(vocabularioDoNicho("clínica", null)).toBe("patient scheduling");
    expect(vocabularioDoNicho("clínica", {})).toBe("patient scheduling");
  });

  it("bank failure turns empty (fail-open)", async () => {
    const db = {
      query: async () => {
        throw new Error("banco fora");
      },
    };
    await expect(personalizacaoDaOrganizacao(db, "org")).resolves.toEqual({});
  });

  it("reads settings from the org line", async () => {
    const db = {
      query: async () => ({ rows: [{ settings: { prospeccao: { vendedor_nome: "Ana" } } }] }),
    };
    await expect(personalizacaoDaOrganizacao(db, "org")).resolves.toEqual({ vendedor_nome: "Ana" });
  });
});
