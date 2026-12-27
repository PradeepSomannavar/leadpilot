import { describe, expect, it, vi } from "vitest";

import { createBrasilApiClient, mapBrasilApiToCompanyFields } from "@/lib/brasil-api/client";
import { formatCnpj, normalizeCnpj, normalizePersonName } from "@/lib/crm-b2b/normalize";
import { applyMapping, suggestColumnMapping } from "@/lib/crm-b2b/spreadsheet";

const VALID_ITEMS: Array<[string, unknown, string]> = [
  ["numérico com máscara", "11.222.333/0001-81", "11222333000181"],
  ["numérico sem máscara", "11222333000181", "11222333000181"],
  ["numérico como número", 11222333000181, "11222333000181"],
  ["alfanumérico da Receita com máscara", "12.ABC.345/01DE-35", "12ABC34501DE35"],
  ["alfanumérico sem máscara", "12ABC34501DE35", "12ABC34501DE35"],
  ["alfanumérico em minúsculas", "12.abc.345/01de-35", "12ABC34501DE35"],
];

const INVALID_ITEMS: Array<[string, unknown]> = [
  ["numérico com o DV errado e máscara certa", "11.222.333/0001-00"],
  ["numérico com o DV errado, sem máscara", "11222333000100"],
  ["numérico com o segundo dígito errado", "11.222.333/0001-80"],
  ["alfanumérico com o DV errado", "12ABC34501DE36"],
  ["alfanumérico com letra no lugar do DV", "12ABC34501DEX5"],
  ["sequência repetida", "00000000000000"],
  ["tamanho curto", "123"],
  ["13 posições em vez de 14", "12ABC34501DE3"],
  ["15 posições em vez de 14", "12ABC34501DE355"],
];

describe("normalizeCnpj", () => {
  it.each(VALID_ITEMS)("Accepts CNPJ %s", (_case, entry, expected) => {
    expect(normalizeCnpj(entry)).toBe(expected);
  });

  it.each(INVALID_ITEMS)("Rejects CNPJ %s", (_caseLocal, entryLocal) => {
    expect(normalizeCnpj(entryLocal)).toBeNull();
  });

  it("Returns alphanumeric CNPJ in Receita-published UPPERCASE format", () => {
    expect(normalizeCnpj("12abc34501de35")).toBe("12ABC34501DE35");
  });

  it.each([
    ["11222333000181", "11.222.333/0001-81"],
    ["12ABC34501DE35", "12.ABC.345/01DE-35"],
    ["12abc34501de35", "12.ABC.345/01DE-35"],
  ])("formatCnpj returns the visual mask of %s", (entryLocal2, expectedLocal) => {
    expect(formatCnpj(entryLocal2)).toBe(expectedLocal);
  });
});

describe("normalizePersonName", () => {
  it("Removes accents and collapses spaces", () => {
    expect(normalizePersonName("  José   da Silva ")).toBe("jose da silva");
  });
});

describe("suggestColumnMapping", () => {
  it("recognizes English headers", () => {
    const m = suggestColumnMapping(["Business", "CNPJ", "Person", "Phone", "Job title"]);
    expect(m.company_name).toBe("Business");
    expect(m.cnpj).toBe("CNPJ");
    expect(m.person_name).toBe("Person");
    expect(m.phone).toBe("Phone");
    expect(m.job_title).toBe("Job title");
  });
});

describe("applyMapping", () => {
  it("Extracts fields through mapped columns", () => {
    const headers = ["Razão", "CNPJ", "Name", "Fone"];
    const mapping = {
      legal_name: "Razão",
      cnpj: "CNPJ",
      person_name: "Name",
      phone: "Fone",
    };
    const row = applyMapping(headers, ["Globo", "11222333000181", "José", "85999991111"], mapping);
    expect(row.legal_name).toBe("Globo");
    expect(row.phone).toBe("85999991111");
  });
});

describe("BrasilAPI client", () => {
  it("invalid_cnpj without network access", async () => {
    const client = createBrasilApiClient({ fetchFn: vi.fn() as unknown as typeof fetch });
    const r = await client.lookupCnpj("123");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe("invalid_cnpj");
  });

  it("Maps 404", async () => {
    const fetchFn = vi.fn().mockResolvedValue({ ok: false, status: 404 });
    const client = createBrasilApiClient({ fetchFn: fetchFn as unknown as typeof fetch });
    const r = await client.lookupCnpj("11222333000181");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe("not_found");
  });

  it("mapBrasilApiToCompanyFields fills the legal name", () => {
    const fields = mapBrasilApiToCompanyFields({
      razao_social: "ACME LTDA",
      nome_fantasia: "Acme",
      municipio: "Fortaleza",
      uf: "CE",
    });
    expect(fields.legal_name).toBe("ACME LTDA");
    expect(fields.city).toBe("Fortaleza");
  });
});
