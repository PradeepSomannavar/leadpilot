import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";

const container = process.env.TEST_DB_CONTAINER;
if (!container) {
  throw new Error("TEST_DB_CONTAINER not set — rode via `pnpm test:db` (scripts/test-db.sh)");
}

const PORT = Number(process.env.TEST_DB_PORT ?? 54329);
const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${PORT}/postgres`,
  max: 2,
});

const ORG_PYG = "d0400000-0000-4000-8000-000000000001";
const ORG_DEFAULT = "d0400000-0000-4000-8000-000000000002";

async function build(org: string, suffix: string) {
  const pipeline = `d0400${suffix}00-0000-4000-8000-000000000003`;
  const stage = `d0400${suffix}00-0000-4000-8000-000000000004`;
  const contact = `d0400${suffix}00-0000-4000-8000-000000000005`;
  await pool.query(
    `insert into crm_pipelines (id, organization_id, name, slug) values ($1, $2, 'Funil', $3)`,
    [pipeline, org, `funil-0400-${suffix}`],
  );
  await pool.query(
    `insert into crm_stages (id, organization_id, pipeline_id, name, slug, position)
     values ($1, $2, $3, 'Entrada', 'entrada', 1)`,
    [stage, org, pipeline],
  );
  await pool.query(`insert into contacts (id, organization_id, name) values ($1, $2, 'Cliente')`, [contact, org]);
  return { funil: pipeline, etapa: stage, contato: contact };
}

async function be(org: string, f: { funil: string; etapa: string; contato: string }) {
  const { rows } = await pool.query<{ id: string }>(
    `select public.fn_nascer_lead_da_conversa($1, $2, $3, $4, 'Negócio', 'whatsapp') as id`,
    [org, f.contato, f.funil, f.etapa],
  );
  const { rows: l } = await pool.query<{ currency: string }>("select currency from crm_leads where id = $1", [rows[0]!.id]);
  return l[0]!.currency;
}

beforeAll(async () => {
  await pool.query(
    `insert into organizations (id, slug, legal_name, display_name, currency)
     values ($1, 'org-0400-pyg', 'Loja em Guarani LTDA', 'Loja em Guarani', 'PYG'),
            ($2, 'org-0400-padrao', 'Padrão LTDA', 'Padrão', default)
     on conflict (id) do nothing`,
    [ORG_PYG, ORG_DEFAULT],
  );
});

afterAll(async () => {
  await pool.query("delete from organizations where id in ($1, $2)", [ORG_PYG, ORG_DEFAULT]);
  await pool.end();
});

describe("fn_nascer_lead_da_conversa — the currency of business", () => {
  it("organization in Guarani: the business was born in PYG", async () => {
    expect(await be(ORG_PYG, await build(ORG_PYG, "1"))).toBe("PYG");
  });

  it("organization that did not choose currency: that of the organization, which is the default BRL", async () => {
    expect(await be(ORG_DEFAULT, await build(ORG_DEFAULT, "2"))).toBe("BRL");
  });
});
