
import { randomUUID } from "node:crypto";

import pg from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { apresentacaoOferecidaNoTurno } from "@/lib/catalogo/apresentacao-ligada";

vi.mock("@/lib/organizacao/capacidades", () => ({
  capacidadesDaOrganizacao: vi.fn(async () => ["apresentacao_do_catalogo"]),
}));

const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${process.env.TEST_DB_PORT ?? 54329}/postgres`,
  max: 2,
});
const [ACTIVE, ONLY_INACTIVE, WITHOUTROW] = [randomUUID(), randomUUID(), randomUUID()];
const offered = (org: string) =>
  apresentacaoOferecidaNoTurno({} as never, pool, org, {
    warn: (message) => { throw new Error(message); },
  });

beforeAll(async () => {
  for (const org of [ACTIVE, ONLY_INACTIVE, WITHOUTROW]) {
    await pool.query(
      "insert into organizations(id,slug,legal_name,display_name) values($1::uuid,$1::text,'Sintética','Sintética')",
      [org],
    );
  }
  for (const [org, active] of [[ACTIVE, true], [ONLY_INACTIVE, false]] as const) {
    const product = randomUUID();
    await pool.query(
      "insert into catalog_products(id,organization_id,codigo,nome,preco_cents) values($1,$2,'A','Produto',100)",
      [product, org],
    );
    await pool.query(
      "insert into catalog_product_presentations(organization_id,catalog_product_id,enabled,kind,text_content) values($1,$2,$3,'text','Texto')",
      [org, product, active],
    );
  }
});
afterAll(() => pool.end());

describe("presentation offered in shift", () => {
  it("only the organization with active presentation receives the tool", async () => {
    expect(await offered(ACTIVE)).toBe(true);
    expect(await offered(ONLY_INACTIVE)).toBe(false);
    expect(await offered(WITHOUTROW)).toBe(false);
  });
});
