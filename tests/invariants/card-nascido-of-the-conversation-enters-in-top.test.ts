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

const ORG = "d9058000-0000-4000-8000-000000000001";
const PIPELINE = "d9058000-0000-4000-8000-000000000003";
const STAGECHEIA = "d9058000-0000-4000-8000-000000000004";
const STAGEVAZIA = "d9058000-0000-4000-8000-000000000005";

let sequence = 0;
function id(): string {
  sequence += 1;
  return `d9058000-0000-4000-8000-${String(1000 + sequence).padStart(12, "0")}`;
}

async function contact(): Promise<string> {
  const c = id();
  await pool.query(`insert into contacts (id, organization_id, name) values ($1, $2, 'Pessoa')`, [c, ORG]);
  return c;
}

async function cardIn(stage: string, position: number): Promise<string> {
  const l = id();
  await pool.query(
    `insert into crm_leads (id, organization_id, pipeline_id, stage_id, contact_id, title, position_in_stage)
     values ($1, $2, $3, $4, $5, 'Residente', $6)`,
    [l, ORG, PIPELINE, stage, await contact(), position],
  );
  return l;
}

async function be(stage: string): Promise<string> {
  const { rows } = await pool.query<{ id: string | null }>(
    `select public.fn_nascer_lead_da_conversa($1, $2, $3, $4, 'Conversa nova', 'whatsapp') as id`,
    [ORG, await contact(), PIPELINE, stage],
  );
  expect(rows[0]!.id, "contato sem negócio aberto ganha card").not.toBeNull();
  return rows[0]!.id!;
}


async function column(stage: string): Promise<Array<{ id: string; pos: number }>> {
  const { rows } = await pool.query<{ id: string; pos: string }>(
    `select id, position_in_stage::text as pos from crm_leads
      where organization_id = $1 and stage_id = $2 and status <> 'archived'
      order by position_in_stage, id`,
    [ORG, stage],
  );
  return rows.map((r) => ({ id: r.id, pos: Number(r.pos) }));
}

beforeAll(async () => {
  await pool.query(
    `insert into organizations (id, slug, legal_name, display_name)
     values ($1, 'org-9058', 'Org 9058', 'Org 9058') on conflict (id) do nothing`,
    [ORG],
  );
  await pool.query(
    `insert into crm_pipelines (id, organization_id, name, slug) values ($1, $2, 'Funil', 'funil-9058')`,
    [PIPELINE, ORG],
  );
  await pool.query(
    `insert into crm_stages (id, organization_id, pipeline_id, name, slug, position)
     values ($1, $3, $4, 'Cheia', 'cheia-9058', 1), ($2, $3, $4, 'Vazia', 'vazia-9058', 2)`,
    [STAGECHEIA, STAGEVAZIA, ORG, PIPELINE],
  );
});

afterAll(async () => {
  await pool.end();
});

describe("fn_nascer_lead_da_conversa — the card is born at the TOP of the stage (9058, #3461)", () => {
  it("⭐ the card born from the conversation is ABOVE whoever entered at the top before him", async () => {


    await cardIn(STAGECHEIA, 2000);
    await cardIn(STAGECHEIA, -1000);

    const newValue = await be(STAGECHEIA);
    const order = await column(STAGECHEIA);

    expect(order[0]!.id, "o primeiro da coluna é o recém-nascido").toBe(newValue);
    expect(order[0]!.pos).toBe(-2000);
  });

  it("the second birth is above the first — whoever arrives last is the first", async () => {
    const first = await be(STAGECHEIA);
    const second = await be(STAGECHEIA);
    const order = (await column(STAGECHEIA)).map((c) => c.id);

    expect(order.indexOf(second)).toBe(0);
    expect(order.indexOf(first)).toBe(1);
  });

  it("empty step: the card spawns in 1000, as a hand-created", async () => {
    const newValue = await be(STAGEVAZIA);
    expect(await column(STAGEVAZIA)).toEqual([{ id: newValue, pos: 1000 }]);
  });
});
