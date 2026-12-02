import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";

import { MENSAGEM_DE_CNPJ_INVALIDO } from "@/lib/crm-b2b/normalize";
import { parseImportFile } from "@/lib/planilha/ler-arquivo";

import { processCompaniesPeopleImport } from "./import-process";

vi.mock("@/lib/crm-b2b/enrich", () => ({ enrichCompanyFromBrasilApi: vi.fn() }));

type Writing = { tabela: string; operacao: string; dados: Record<string, unknown> };
type ResponseOfWriting = { data: null; error: { code: string; message: string } | null };
type Query = {
  insert(dataLocal: Record<string, unknown>): Query;
  update(dataLocal2: Record<string, unknown>): Query;
  upsert(dataLocal3: Record<string, unknown>): Query;
  select(): Query;
  eq(): Query;
  maybeSingle(): Promise<{ data: null; error: null }>;
  single(): Promise<{ data: { id: string }; error: null }>;
  then(resolve: (value: ResponseOfWriting) => unknown): Promise<unknown>;
};

function database(failuresOfLink = 0) {
  const writes: Writing[] = [];
  let sequence = 0;
  const customer = {
    from(table: string) {
      let error: ResponseOfWriting["error"] = null;
      const query: Query = {
        insert(dataLocal4: Record<string, unknown>) {
          writes.push({ tabela: table, operacao: "insert", dados: dataLocal4 });
          return query;
        },
        update(dataLocal5: Record<string, unknown>) {
          writes.push({ tabela: table, operacao: "update", dados: dataLocal5 });
          return query;
        },
        upsert(dataLocal6: Record<string, unknown>) {
          writes.push({ tabela: table, operacao: "upsert", dados: dataLocal6 });
          if (table === "company_people" && failuresOfLink > 0) {
            failuresOfLink -= 1;
            error = { code: "57014", message: "canceling statement due to statement timeout" };
          }
          return query;
        },
        select() {
          return query;
        },
        eq() {
          return query;
        },
        maybeSingle: async () => ({ data: null, error: null }),
        single: async () => ({ data: { id: `${table}-${++sequence}` }, error: null }),
        then(resolve: (valueLocal: ResponseOfWriting) => unknown) {
          return Promise.resolve({ data: null, error }).then(resolve);
        },
      };
      return query;
    },
  } as unknown as SupabaseClient;
  return { cliente: customer, escritas: writes };
}

async function importLocal(rows: string[][], failuresOfLinkLocal = 0) {
  const db = database(failuresOfLinkLocal);
  const result = await processCompaniesPeopleImport(db.cliente, {
    organizationId: "11111111-1111-4111-8111-111111111111",
    userId: "22222222-2222-4222-8222-222222222222",
    batchId: "33333333-3333-4333-8333-333333333333",
    sheet: { headers: ["Business", "CNPJ", "Person", "Phone"], rows },
    mapping: { company_name: "Business", cnpj: "CNPJ", person_name: "Person", phone: "Phone" },
    enrichCompanies: false,
  });
  return { ...db, resultado: result };
}

describe("Import distinguishes invalid CNPJ from missing CNPJ (#3497)", () => {
  it("Distinct invalid documents with the same name fail without creating entities or links", async () => {
    const { resultado: resultLocal, escritas: writesLocal } = await importLocal([
      ["Mesma Empresa", "11.222.333/0001-00", "Pessoa A", "85999991111"],
      ["Mesma Empresa", "11222333000182", "Pessoa B", "85988881111"],
    ]);
    expect(resultLocal).toEqual({
      successful_rows: 0,
      failed_rows: 2,
      conflict_rows: 0,
      processed_rows: 2,
    });
    expect(writesLocal.filter((e) => !["import_batches", "import_rows"].includes(e.tabela))).toEqual(
      [],
    );
    const rowsLocal = writesLocal.filter((e) => e.tabela === "import_rows" && e.operacao === "update");
    expect(rowsLocal).toHaveLength(2);
    for (const { dados: dataLocal7 } of rowsLocal) {
      expect(dataLocal7).toMatchObject({
        status: "failed",
        error: MENSAGEM_DE_CNPJ_INVALIDO,
        company_id: null,
        person_id: null,
        contact_id: null,
      });
    }
  });

  it("Blank CNPJ preserves within-batch name grouping", async () => {
    const { resultado: resultLocal2, escritas: writesLocal2 } = await importLocal([
      ["Mesma Empresa", "", "", ""],
      ["Mesma Empresa", "  ", "", ""],
    ]);
    expect(resultLocal2.successful_rows).toBe(2);
    const companies = writesLocal2.filter((e) => e.tabela === "companies");
    expect(companies).toHaveLength(1);
    expect(companies[0]!.dados).not.toHaveProperty("cnpj");
  });

  it("History retains row numbers even after an empty record", async () => {
    const csv = new TextEncoder().encode("Empresa;CNPJ\n\nEmpresa Alfa;12ABC34501DE36\n");
    const file = await parseImportFile(csv.buffer, "empresas.csv");
    if (!file.ok) throw new Error(file.error);
    const { cliente: customerLocal, escritas: writesLocal3 } = database();

    const resultLocal3 = await processCompaniesPeopleImport(customerLocal, {
      organizationId: "11111111-1111-4111-8111-111111111111",
      userId: "22222222-2222-4222-8222-222222222222",
      batchId: "33333333-3333-4333-8333-333333333333",
      sheet: file.sheet,
      mapping: { company_name: "Business", cnpj: "CNPJ" },
      enrichCompanies: false,
    });

    expect(resultLocal3).toMatchObject({ failed_rows: 1, processed_rows: 1 });
    const insertion = writesLocal3.find((e) => e.tabela === "import_rows" && e.operacao === "insert");
    expect(insertion?.dados.row_number).toBe(3);
  });

  it("Valid masked/unmasked CNPJ preserves deduplication and company document", async () => {
    const { resultado: resultLocal4, escritas: writesLocal4 } = await importLocal([
      ["Business", "11.222.333/0001-81", "", ""],
      ["Business", "11222333000181", "", ""],
    ]);
    expect(resultLocal4.successful_rows).toBe(2);
    const companiesLocal = writesLocal4.filter((e) => e.tabela === "companies");
    expect(companiesLocal).toHaveLength(1);
    expect(companiesLocal[0]!.dados).toMatchObject({
      organization_id: "11111111-1111-4111-8111-111111111111",
      cnpj: "11222333000181",
      normalized_cnpj: "11222333000181",
    });
  });

  it("Receita alphanumeric CNPJ is normalized to uppercase", async () => {
    const { resultado: resultLocal5, escritas: writesLocal5 } = await importLocal([
      ["Empresa Alfa", "12.abc.345/01de-35", "", ""],
    ]);
    expect(resultLocal5.successful_rows).toBe(1);
    const companiesLocal2 = writesLocal5.filter((e) => e.tabela === "companies");
    expect(companiesLocal2).toHaveLength(1);
    expect(companiesLocal2[0]!.dados).toMatchObject({
      cnpj: "12ABC34501DE35",
      normalized_cnpj: "12ABC34501DE35",
    });
  });

  it("An incorrect alphanumeric check digit fails the row without creating a company", async () => {
    const { resultado: resultLocal6, escritas: writesLocal6 } = await importLocal([["Empresa Alfa", "12ABC34501DE36", "", ""]]);
    expect(resultLocal6.failed_rows).toBe(1);
    expect(writesLocal6.filter((e) => e.tabela === "companies")).toEqual([]);
    const rowsLocal2 = writesLocal6.filter((e) => e.tabela === "import_rows" && e.operacao === "update");
    expect(rowsLocal2).toHaveLength(1);
    expect(rowsLocal2[0]!.dados).toMatchObject({
      status: "failed",
      error:
        "Invalid CNPJ: check the 12 positions (digits or letters) and the 2 check digits.",
    });
  });
});

describe("Company-person link during import", () => {
  const row = ["Business", "11222333000181", "Pessoa A", ""];

  it("Records link failure in row history and batch totals", async () => {
    const { resultado: resultLocal7, escritas: writesLocal7 } = await importLocal([row], 1);

    expect(resultLocal7).toEqual({
      successful_rows: 0,
      failed_rows: 1,
      conflict_rows: 0,
      processed_rows: 1,
    });
    expect(
      writesLocal7.find((e) => e.tabela === "import_rows" && e.operacao === "update")?.dados,
    ).toMatchObject({
      status: "failed",
      error: "Failed to link the person to the company.",
      company_id: "companies-2",
      person_id: "people-3",
    });
    expect(writesLocal7.at(-1)?.dados).toMatchObject({
      status: "completed",
      successful_rows: 0,
      failed_rows: 1,
    });
  });

  it("Retries linking on the next row with the same IDs and reuses confirmed links", async () => {
    const { resultado: resultLocal8, escritas: writesLocal8 } = await importLocal([row, row, row], 1);

    expect(
      writesLocal8.filter((e) => e.tabela === "companies" && e.operacao === "insert"),
    ).toHaveLength(1);
    expect(writesLocal8.filter((e) => e.tabela === "people" && e.operacao === "insert")).toHaveLength(
      1,
    );
    const links = writesLocal8.filter((e) => e.tabela === "company_people");
    expect(links).toHaveLength(2);
    expect(links[1]).toEqual(links[0]);
    expect(
      writesLocal8
        .filter((e) => e.tabela === "import_rows" && e.operacao === "update")
        .map((e) => e.dados.status),
    ).toEqual(["failed", "success", "success"]);
    expect(resultLocal8).toMatchObject({ successful_rows: 2, failed_rows: 1, processed_rows: 3 });
  });
});
