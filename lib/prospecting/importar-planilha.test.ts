import { describe, expect, it, vi } from "vitest";

import type { SpreadsheetCandidate } from "./importacao-previa";
import type { Prospect } from "./schema";
import { importSpreadsheet } from "./store";

const ORG = "11111111-1111-4111-8111-111111111111";
const REQUEST_ID = "22222222-2222-4222-8222-222222222222";
const CAMPAIGN = "33333333-3333-4333-8333-333333333333";
const PHONE_ENTERS = "+5511900000001";
const PHONE_CONTACT = "+5511900000002";
const PHONE_SUPPRESSED = "+5511900000003";

function prospect(phone: string): Prospect {
  return {
    key: `planilha:${phone}`,
    name: "Empresa Exemplo",
    phone,
    website: null,
    category: null,
    address: null,
    maps_url: null,
    rating: null,
    reviews: null,
    emails: [],
    socials: [],
  };
}

const SPREADSHEET = {
  candidatos: [
    { linha: 2, prospect: prospect(PHONE_ENTERS) },
    { linha: 3, prospect: prospect(PHONE_CONTACT) },
    { linha: 4, prospect: prospect(PHONE_SUPPRESSED) },
  ] as SpreadsheetCandidate[],
  erros: [],
};

function double(options: { campanhaExistente?: Record<string, unknown> | null } = {}) {
  const sqls: { sql: string; params: unknown[] | undefined }[] = [];
  const query = vi.fn(async (sql: string, params?: unknown[]) => {
    sqls.push({ sql, params });
    if (sql.includes("pg_try_advisory_lock")) return { rows: [{ locked: true }], rowCount: 1 };
    if (sql.includes("from prospecting_campaigns where organization_id=$1 and request_id=$2"))
      return { rows: options.campanhaExistente ? [options.campanhaExistente] : [], rowCount: 0 };
    if (sql.includes("from contact_phones cp"))
      return { rows: [{ phone: PHONE_CONTACT }], rowCount: 1 };
    if (sql.includes("from contacts c")) return { rows: [], rowCount: 0 };
    if (sql.includes("from unnest($2::text[])"))
      return { rows: [{ phone: PHONE_SUPPRESSED }], rowCount: 1 };
    if (sql.includes("insert into prospecting_campaigns"))
      return {
        rows: [{ id: CAMPAIGN, organization_id: ORG, name: params?.[2], search: params?.[3] }],
        rowCount: 1,
      };
    if (sql.includes("insert into prospecting_candidates")) return { rows: [], rowCount: 1 };
    return { rows: [], rowCount: 0 };
  });
  const client = { query, release: vi.fn() };
  return { pool: { connect: async () => client, query } as never, sqls, client };
}

const FIELDS = {
  name: "Lista da feira",
  niche: "padarias",
  origem_da_lista: "clientes da feira X",
  avaliar_site: true,
  gerar_previa: false,
  arquivo_bytes: 512,
  linhas: 3,
};

describe("Import spreadsheet — draft campaign", () => {
  it("Starts succeeded with importacao source and no search execution", async () => {
    const { pool, sqls } = double();
    await importSpreadsheet(pool, ORG, REQUEST_ID, FIELDS, SPREADSHEET);

    const insert = sqls.find((q) => q.sql.includes("insert into prospecting_campaigns"));
    expect(insert).toBeDefined();
    expect(insert!.sql).toContain("'succeeded'");
    expect(insert!.sql).not.toContain("run_id");
    expect(insert!.params?.slice(0, 3)).toEqual([ORG, REQUEST_ID, "Lista da feira"]);
    expect(insert!.params?.[3]).toMatchObject({
      origem: "importacao",
      name: "Lista da feira",
      niche: "padarias",
      origem_da_lista: "clientes da feira X",
      arquivo_bytes: 512,
      linhas: 3,
    });
  });

  it("Saves only eligible rows; CRM contacts and LGPD suppressions are not candidates", async () => {
    const { pool, sqls } = double();
    await importSpreadsheet(pool, ORG, REQUEST_ID, FIELDS, SPREADSHEET);

    const inserts = sqls.filter((q) => q.sql.includes("insert into prospecting_candidates"));
    expect(inserts).toHaveLength(1);
    expect(inserts[0]!.params?.[2]).toBe(`planilha:${PHONE_ENTERS}`);
    expect(inserts[0]!.params?.[3]).toBe(PHONE_ENTERS);
  });

  it("Rejections return reasons and consistent counts", async () => {
    const { pool } = double();
    const r = await importSpreadsheet(pool, ORG, REQUEST_ID, FIELDS, SPREADSHEET);
    expect(r.inseridos).toBe(1);
    expect(r.total_linhas).toBe(3);
    expect(r.ja_na_base).toBe(2);
    expect(r.fora.map((f) => f.codigo)).toEqual(["contato_do_crm", "suprimido_lgpd"]);
    expect(r.resumo.suprimido_lgpd).toBe(1);
    expect(r.repetida).toBe(false);
  });

  it("Campaign skipped_count includes every excluded row", async () => {
    const { pool, sqls } = double();
    await importSpreadsheet(pool, ORG, REQUEST_ID, FIELDS, SPREADSHEET);
    const update = sqls.find((q) => q.sql.includes("update prospecting_campaigns"));
    expect(update!.params).toEqual([ORG, CAMPAIGN, 1, 2]);
  });

  it("Repeating request_id returns the existing campaign without creating candidates", async () => {
    const { pool, sqls } = double({
      campanhaExistente: { id: CAMPAIGN, result_count: 1, skipped_count: 2 },
    });
    const r = await importSpreadsheet(pool, ORG, REQUEST_ID, FIELDS, SPREADSHEET);
    expect(r.repetida).toBe(true);
    expect(r.campaign.id).toBe(CAMPAIGN);
    expect(sqls.some((q) => q.sql.includes("insert into prospecting_candidates"))).toBe(false);
    expect(sqls.some((q) => q.sql.includes("insert into prospecting_campaigns"))).toBe(false);
  });
});
