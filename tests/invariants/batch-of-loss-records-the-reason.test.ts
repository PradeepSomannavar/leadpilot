import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";

const container = process.env.TEST_DB_CONTAINER;
if (!container) {
  throw new Error("TEST_DB_CONTAINER not set — rode via `pnpm test:db` (scripts/test-db.sh)");
}

const PORT = Number(process.env.TEST_DB_PORT ?? 54329);
const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${PORT}/postgres`,
  max: 3,
});

const ORG = "917e0000-0000-4000-8000-000000000917";
let pipeline = "";
let stageOpen = "";
let stageOfLoss = "";
let stageCommon = "";


async function twoDealsAbertos(): Promise<[string, string]> {
  const { rows } = await pool.query<{ id: string }>(
    `insert into crm_leads (organization_id, pipeline_id, stage_id, title, status)
     values ($1, $2, $3, 'Negócio A', 'open'), ($1, $2, $3, 'Negócio B', 'open')
     returning id`,
    [ORG, pipeline, stageOpen],
  );
  return [rows[0]!.id, rows[1]!.id];
}

async function moveInBatch(
  ids: string[],
  stage: string,
  reason: string | null,
): Promise<{ rows: number }> {
  const { rows } = await pool.query(
    "select * from fn_mover_leads_em_lote($1, $2, $3, $4)",
    [ORG, ids, stage, reason],
  );
  return { rows: rows.length };
}

beforeAll(async () => {
  await pool.query(
    `insert into organizations (id, slug, legal_name, display_name)
     values ($1, 'org-lote-perda', 'Lote LTDA', 'Lote') on conflict (id) do nothing`,
    [ORG],
  );
  const { rows: p } = await pool.query<{ id: string }>(
    `insert into crm_pipelines (organization_id, name, slug, position)
     values ($1, 'Comercial', 'comercial-lote-perda', 100) returning id`,
    [ORG],
  );
  pipeline = p[0]!.id;
  const stage = async (name: string, slug: string, post: number, loss: boolean) => {
    const { rows } = await pool.query<{ id: string }>(
      `insert into crm_stages (organization_id, pipeline_id, name, slug, position, is_lost)
       values ($1, $2, $3, $4, $5, $6) returning id`,
      [ORG, pipeline, name, slug, post, loss],
    );
    return rows[0]!.id;
  };
  stageOpen = await stage("Income", "entrada-lote", 1, false);
  stageCommon = await stage("Negociando", "negociando-lote", 2, false);
  stageOfLoss = await stage("Lost", "perdido-lote", 3, true);
});

afterAll(async () => {
  await pool.query("delete from organizations where id = $1", [ORG]);
  await pool.end();
});

describe("the lot to a LOSS step", () => {
  it("WITHOUT reason, the bank refuses the entire batch — 23514, CHECK", async () => {
    const ids = await twoDealsAbertos();
    await expect(moveInBatch(ids, stageOfLoss, null)).rejects.toMatchObject({
      code: "23514",
      constraint: "crm_leads_lost_reason_required",
    });


    const { rows } = await pool.query<{ n: string }>(
      "select count(*) as n from crm_leads where id = any($1) and stage_id = $2",
      [ids, stageOpen],
    );
    expect(Number(rows[0]!.n)).toBe(2);
  });

  it("WITH motif, both move and the motif is engraved in the SAME writing", async () => {
    const ids = await twoDealsAbertos();
    const r = await moveInBatch(ids, stageOfLoss, "price");
    expect(r.rows).toBe(2);

    const { rows } = await pool.query<{ status: string; lost_reason: string; closed_at: string }>(
      "select status, lost_reason, closed_at from crm_leads where id = any($1) order by title",
      [ids],
    );
    expect(rows).toHaveLength(2);
    for (const row of rows) {
      expect(row.status).toBe("lost");
      expect(row.lost_reason).toBe("price");
      expect(row.closed_at).not.toBeNull();
    }
  });

  it("reason outside the funnel vocabulary is declined — 22023 `lost_reason_invalid`", async () => {


    const ids = await twoDealsAbertos();
    await expect(moveInBatch(ids, stageOfLoss, "moved_to_pipeline_X")).rejects.toMatchObject({
      code: "22023",
    });
  });

  it("reason extended by PIPELINE passes (the vocabulary is not just the canonical)", async () => {
    await pool.query(
      `update crm_pipelines set settings = jsonb_set(coalesce(settings, '{}'::jsonb),
         '{lost_reasons}', '["achou_mais_perto"]'::jsonb) where id = $1`,
      [pipeline],
    );
    const ids = await twoDealsAbertos();
    const r = await moveInBatch(ids, stageOfLoss, "achou_mais_perto");
    expect(r.rows).toBe(2);
    const { rows } = await pool.query<{ lost_reason: string }>(
      "select lost_reason from crm_leads where id = $1",
      [ids[0]],
    );
    expect(rows[0]!.lost_reason).toBe("achou_mais_perto");
  });
});

describe("the batch for a COMMON step", () => {
  it("for no reason, moves normally — the path where `$4` remains in the format text", async () => {
    const ids = await twoDealsAbertos();
    const r = await moveInBatch(ids, stageCommon, null);
    expect(r.rows).toBe(2);

    const { rows } = await pool.query<{ status: string; lost_reason: string | null; pos: string }>(
      `select status, lost_reason, position_in_stage as pos from crm_leads
        where id = any($1) order by position_in_stage`,
      [ids],
    );
    expect(rows.map((l) => l.status)).toEqual(["open", "open"]);
    expect(rows.map((l) => l.lost_reason)).toEqual([null, null]);


    expect(new Set(rows.map((l) => l.pos)).size).toBe(2);
  });

  it("the RETIRED reason for the card is not revalidated when the batch does not send a reason", async () => {
    const vocabulary = async (reasons: string[]) =>
      pool.query(
        `update crm_pipelines set settings = jsonb_set(coalesce(settings, '{}'::jsonb),
           '{lost_reasons}', $2::jsonb) where id = $1`,
        [pipeline, JSON.stringify(reasons)],
      );

    await vocabulary(["achou_mais_perto"]);
    const ids = await twoDealsAbertos();
    await moveInBatch(ids, stageOfLoss, "achou_mais_perto");
    await vocabulary([]);

    const r = await moveInBatch(ids, stageOfLoss, null);
    expect(r.rows).toBe(2);
    const { rows } = await pool.query<{ lost_reason: string }>(
      "select lost_reason from crm_leads where id = any($1)",
      [ids],
    );
    expect(rows.map((l) => l.lost_reason)).toEqual(["achou_mais_perto", "achou_mais_perto"]);

    const open = await twoDealsAbertos();
    await expect(moveInBatch(open, stageOfLoss, "achou_mais_perto")).rejects.toMatchObject({
      code: "22023",
    });
  });
});
