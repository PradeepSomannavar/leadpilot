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

const ORG = "20490000-0000-4000-8000-000000002049";
let pipeline = "";
let stageOpen = "";
let stageOfLoss = "";


async function loseWith(reason: string): Promise<{ status: string; lost_reason: string }> {
  const { rows } = await pool.query<{ id: string }>(
    `insert into crm_leads (organization_id, pipeline_id, stage_id, title, status)
     values ($1, $2, $3, 'Negócio', 'open') returning id`,
    [ORG, pipeline, stageOpen],
  );
  const { rows: after } = await pool.query<{ status: string; lost_reason: string }>(
    `update crm_leads set stage_id = $2, lost_reason = $3 where id = $1
     returning status, lost_reason`,
    [rows[0]!.id, stageOfLoss, reason],
  );
  return after[0]!;
}

beforeAll(async () => {
  await pool.query(
    `insert into organizations (id, slug, legal_name, display_name)
     values ($1, 'org-parar-2049', 'Parar LTDA', 'Parar') on conflict (id) do nothing`,
    [ORG],
  );
  const { rows: p } = await pool.query<{ id: string }>(
    `insert into crm_pipelines (organization_id, name, slug, position)
     values ($1, 'Comercial', 'comercial-parar-2049', 100) returning id`,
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
  stageOpen = await stage("Income", "entrada-parar-2049", 1, false);
  stageOfLoss = await stage("Lost", "perdido-parar-2049", 2, true);
});

afterAll(async () => {
  await pool.query("delete from organizations where id = $1", [ORG]);
  await pool.end();
});

describe("reason for loss of those who asked not to receive messages", () => {
  it("`opted_out_of_messages` closes the deal as lost", async () => {
    expect(await loseWith("opted_out_of_messages")).toEqual({
      status: "lost",
      lost_reason: "opted_out_of_messages",
    });
  });

  it("control: reason outside the vocabulary is rejected — 22023 `lost_reason_invalid`", async () => {
    await expect(loseWith("pediu_silencio")).rejects.toMatchObject({ code: "22023" });
  });
});
