import { describe, expect, it } from "vitest";
import {
  salespersonVoiceBlock,
  readPersonalization,
  organizationPersonalization,
} from "@/lib/prospecting/personalizar";
import { nicheVocabulary } from "@/lib/prospecting/estrategia-site";

describe("personalizar", () => {
  it("reads the slice without ever launching", () => {
    expect(readPersonalization(null)).toEqual({});
    expect(readPersonalization("lixo")).toEqual({});
    expect(readPersonalization({ prospeccao: null })).toEqual({});
    expect(
      readPersonalization({ prospeccao: { vendedor_nome: "Ana", vocabulario: { clinica: "pacientes" } } }),
    ).toEqual({ vendedor_nome: "Ana", vocabulario: { clinica: "pacientes" } });

    expect(readPersonalization({ prospeccao: { outra_coisa: 1 } })).toEqual({});
  });

  it("empty voice does not change the prompt", () => {
    expect(salespersonVoiceBlock({})).toBe("");
    const block = salespersonVoiceBlock({ vendedor_nome: "Ana", vendedor_diferencial: "resposta em 1h" });
    expect(block).toContain("Ana");
    expect(block).toContain("1h");
  });

  it("org override beats basemap", () => {
    expect(nicheVocabulary("clínica", { clinica: "convênios" })).toBe("convênios");
    expect(nicheVocabulary("clínica", null)).toBe("patient scheduling");
    expect(nicheVocabulary("clínica", {})).toBe("patient scheduling");
  });

  it("bank failure turns empty (fail-open)", async () => {
    const db = {
      query: async () => {
        throw new Error("banco fora");
      },
    };
    await expect(organizationPersonalization(db, "org")).resolves.toEqual({});
  });

  it("reads settings from the org line", async () => {
    const db = {
      query: async () => ({ rows: [{ settings: { prospeccao: { vendedor_nome: "Ana" } } }] }),
    };
    await expect(organizationPersonalization(db, "org")).resolves.toEqual({ vendedor_nome: "Ana" });
  });
});
