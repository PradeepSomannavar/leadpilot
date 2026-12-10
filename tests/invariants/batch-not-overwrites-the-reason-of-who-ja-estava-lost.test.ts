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

const ORG = "917e0000-0000-4000-8000-000000002887";
let pipeline = "";
let stageOpen = "";
let stageCommon = "";
let stageOfLoss = "";


async function dealOpen(title: string): Promise<string> {
  const { rows } = await pool.query<{ id: string }>(
    `insert into crm_leads (organization_id, pipeline_id, stage_id, title, status)
     values ($1, $2, $3, $4, 'open') returning id`,
    [ORG, pipeline, stageOpen, title],
  );
  return rows[0]!.id;
}


async function dealLost(reason: string, title: string): Promise<string> {
  const { rows } = await pool.query<{ id: string }>(
    `insert into crm_leads (organization_id, pipeline_id, stage_id, title, status, lost_reason)
     values ($1, $2, $3, $4, 'lost', $5) returning id`,
    [ORG, pipeline, stageOfLoss, title, reason],
  );
  return rows[0]!.id;
}

async function moveInBatch(
  ids: string[],
  stage: string,
  reason: string | null,
): Promise<{ rows: number }> {
  const { rows } = await pool.query("select * from fn_mover_leads_em_lote($1, $2, $3, $4)", [
    ORG,
    ids,
    stage,
    reason,
  ]);
  return { rows: rows.length };
}

async function reasonOf(ids: string[]): Promise<Map<string, string | null>> {
  const { rows } = await pool.query<{ id: string; lost_reason: string | null }>(
    "select id, lost_reason from crm_leads where id = any($1)",
    [ids],
  );
  return new Map(rows.map((l) => [l.id, l.lost_reason]));
}

async function vocabularyOfPipeline(reasons: string[]): Promise<void> {
  await pool.query(
    `update crm_pipelines set settings = jsonb_set(coalesce(settings, '{}'::jsonb),
       '{lost_reasons}', $2::jsonb) where id = $1`,
    [pipeline, JSON.stringify(reasons)],
  );
}

beforeAll(async () => {
  await pool.query(
    `insert into organizations (id, slug, legal_name, display_name)
     values ($1, 'org-lote-2887', 'Lote 2887 LTDA', 'Lote 2887') on conflict (id) do nothing`,
    [ORG],
  );
  const { rows: p } = await pool.query<{ id: string }>(
    `insert into crm_pipelines (organization_id, name, slug, position)
     values ($1, 'Comercial 2887', 'comercial-2887', 100) returning id`,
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
  stageOpen = await stage("Income", "entrada-2887", 1, false);
  stageCommon = await stage("Negociando", "negociando-2887", 2, false);
  stageOfLoss = await stage("Lost", "perdido-2887", 3, true);
});

afterAll(async () => {
  await pool.query("delete from organizations where id = $1", [ORG]);
  await pool.end();
});

describe("#2887 — the lot for a LOSS stage", () => {
  it("the reason for those who were ALREADY lost survives; whoever was not there receives the lot", async () => {
    const alreadyLost = await dealLost("price", "Perdido antes do lote");
    const open = await dealOpen("Aberto no lote A");
    const openB = await dealOpen("Aberto no lote B");

    const r = await moveInBatch([alreadyLost, open, openB], stageOfLoss, "no_response");


    expect(r.rows).toBe(3);
    const reasons = await reasonOf([alreadyLost, open, openB]);

    expect(reasons.get(alreadyLost)).toBe("price");
    expect(reasons.get(open)).toBe("no_response");
    expect(reasons.get(openB)).toBe("no_response");
  });

  it("the preserved card continues to be moved, with a different position from the others", async () => {
    const alreadyLost = await dealLost("price", "Perdido antes do lote 2");
    const openLocal = await dealOpen("Aberto no lote 2");

    const r = await moveInBatch([alreadyLost, openLocal], stageCommon, null);
    expect(r.rows).toBe(2);

    const { rows } = await pool.query<{ id: string; stage_id: string; pos: string }>(
      "select id, stage_id, position_in_stage as pos from crm_leads where id = any($1)",
      [[alreadyLost, openLocal]],
    );
    expect(rows.map((l) => l.stage_id)).toEqual([stageCommon, stageCommon]);


    expect(new Set(rows.map((l) => l.pos)).size).toBe(2);
  });

  it("the card that is ALREADY stopped at the loss stage itself also preserves the reason", async () => {
    const alreadyTarget = await dealLost("price", "Já perdido na etapa de destino");
    const openLocal = await dealOpen("Aberto no lote 4");

    const r = await moveInBatch([alreadyTarget, openLocal], stageOfLoss, "no_response");

    expect(r.rows).toBe(2);
    const reasons = await reasonOf([alreadyTarget, openLocal]);
    expect(reasons.get(alreadyTarget)).toBe("price");
    expect(reasons.get(openLocal)).toBe("no_response");
  });

  it("the RETIRED reason of those who were already lost survives the lot with reason", async () => {
    await vocabularyOfPipeline(["achou_mais_perto"]);
    const alreadyLost = await dealLost("achou_mais_perto", "Perdido com motivo aposentado");
    const openLocal = await dealOpen("Aberto no lote 3");
    await vocabularyOfPipeline([]);

    const r = await moveInBatch([alreadyLost, openLocal], stageOfLoss, "price");
    expect(r.rows).toBe(2);

    const reasons = await reasonOf([alreadyLost, openLocal]);
    expect(reasons.get(alreadyLost)).toBe("achou_mais_perto");
    expect(reasons.get(openLocal)).toBe("price");
  });
});
