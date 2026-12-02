import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { AJUSTE_DE_RITMO_SQL, adjustPace } from "@/lib/prospecting/store";

const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${process.env.TEST_DB_PORT ?? 54329}/postgres`,
  max: 4,
});

const ORG = "0a120000-0000-4000-8000-000000000001";
const ORG_B = "0a120000-0000-4000-8000-000000000002";
const PAUSED = "0a120000-1111-4000-8000-000000000001";
const RUNNING = "0a120000-1111-4000-8000-000000000002";
const DRAFT = "0a120000-1111-4000-8000-000000000003";
const OTHER_ORG = "0a120000-1111-4000-8000-000000000004";
const PAUSED_WITH_SCHEDULE_FUTURE = "0a120000-1111-4000-8000-000000000005";
const PAUSED_WITHOUT_CONFIG = "0a120000-1111-4000-8000-000000000006";

const CONFIG = {
  agent_id: "0a120000-2222-4000-8000-000000000001",
  channel_session_id: "0a120000-2222-4000-8000-000000000002",
  pipeline_id: "0a120000-2222-4000-8000-000000000003",
  stage_id: "0a120000-2222-4000-8000-000000000004",
  qualified_stage_id: "0a120000-2222-4000-8000-000000000005",
  instruction: "Vender consultoria para clínicas.",
  qualification: "Confirmou a necessidade e a decisão.",
  daily_limit: 10,
  interval_minutes: 5,
  legal_basis_ref: "LIA-teste",
};

async function configOf(id: string): Promise<Record<string, unknown> | null> {
  const { rows } = await pool.query("select config from prospecting_campaigns where id = $1", [id]);
  return rows[0]?.config ?? null;
}

beforeAll(async () => {
  await pool.query(
    `insert into organizations(id,slug,legal_name,display_name) values
       ($1,'ritmo-a','A','A'), ($2,'ritmo-b','B','B')`,
    [ORG, ORG_B],
  );
  const inserts = (id: string, org: string, name: string, status: string, config: unknown) =>
    pool.query(


      `insert into prospecting_campaigns(id,organization_id,request_id,name,search,status,config,channel_session_id)
       values ($1,$2,gen_random_uuid(),$3,'{}',$4,$5::jsonb,($5::jsonb->>'channel_session_id')::uuid)`,
      [id, org, name, status, config === null ? null : JSON.stringify(config)],
    );
  await inserts(PAUSED, ORG, "pausada", "paused", CONFIG);
  await inserts(RUNNING, ORG, "rodando", "running", CONFIG);
  await inserts(DRAFT, ORG, "rascunho", "draft", null);
  await inserts(OTHER_ORG, ORG_B, "da outra org", "paused", { ...CONFIG, interval_minutes: 9 });
  await inserts(PAUSED_WITH_SCHEDULE_FUTURE, ORG, "pausada com envio agendado", "paused", {
    ...CONFIG,
    interval_minutes: 120,
  });
  await pool.query(
    "update prospecting_campaigns set next_send_at = now() + interval '2 hours' where id = $1",
    [PAUSED_WITH_SCHEDULE_FUTURE],
  );
  await inserts(PAUSED_WITHOUT_CONFIG, ORG, "pausada sem configuração", "paused", null);
});
afterAll(() => pool.end());

describe("adjust the pacing of a paused campaign", () => {
  it("only changes the limit and range, and preserves everything else in the configuration", async () => {
    const result = await adjustPace(pool as unknown as pg.Pool, ORG, PAUSED, {
      daily_limit: 7,
      interval_minutes: 20,
    });
    expect(result.previous).toEqual({ daily_limit: 10, interval_minutes: 5 });
    expect(result.next).toEqual({ daily_limit: 7, interval_minutes: 20 });
    expect(await configOf(PAUSED)).toEqual({ ...CONFIG, daily_limit: 7, interval_minutes: 20 });
  });

  it("the campaign remains paused after the adjustment", async () => {
    const { rows } = await pool.query("select status from prospecting_campaigns where id = $1", [
      PAUSED,
    ]);
    expect(rows[0]?.status).toBe("paused");
  });
});

describe("the time of the next sending follows the new rhythm", () => {
  const nextSendAlreadyWon = async (id: string) =>
    (
      await pool.query<{ venceu: boolean }>(
        "select next_send_at <= now() as venceu from prospecting_campaigns where id = $1",
        [id],
      )
    ).rows[0]?.venceu;

  it("lowering the interval anticipates the sending that was scheduled with the old rhythm", async () => {
    expect(await nextSendAlreadyWon(PAUSED_WITH_SCHEDULE_FUTURE)).toBe(false);
    await adjustPace(pool as unknown as pg.Pool, ORG, PAUSED_WITH_SCHEDULE_FUTURE, {
      daily_limit: 10,
      interval_minutes: 15,
    });
    expect(await nextSendAlreadyWon(PAUSED_WITH_SCHEDULE_FUTURE)).toBe(true);
  });

  it("Never POSTPON a shipment that has already expired", async () => {
    const before = (
      await pool.query<{ t: string }>(
        "select next_send_at::text as t from prospecting_campaigns where id = $1",
        [PAUSED],
      )
    ).rows[0]?.t;
    await adjustPace(pool as unknown as pg.Pool, ORG, PAUSED, {
      daily_limit: 7,
      interval_minutes: 1440,
    });
    const after = (
      await pool.query<{ t: string }>(
        "select next_send_at::text as t from prospecting_campaigns where id = $1",
        [PAUSED],
      )
    ).rows[0]?.t;
    expect(before).toBeDefined();
    expect(after).toBeDefined();
    expect((after ?? "") <= (before ?? "")).toBe(true);
  });
});

describe("those who cannot adjust do not change anything", () => {
  it("another organization, with the right campaign id, receives 404 and the line does not change", async () => {
    const before = await configOf(PAUSED);
    await expect(
      adjustPace(pool as unknown as pg.Pool, ORG_B, PAUSED, {
        daily_limit: 1,
        interval_minutes: 1440,
      }),
    ).rejects.toMatchObject({ status: 404 });
    expect(await configOf(PAUSED)).toEqual(before);
  });

  it("the raw update also refuses the wrong organization — the guard does not just reside in the previous reading", async () => {
    const before = await configOf(PAUSED);
    const { rows } = await pool.query(AJUSTE_DE_RITMO_SQL, [ORG_B, PAUSED, 1, 1440]);
    expect(rows).toHaveLength(0);
    expect(await configOf(PAUSED)).toEqual(before);
  });

  it("campaign running: 409 and the line does not change", async () => {
    await expect(
      adjustPace(pool as unknown as pg.Pool, ORG, RUNNING, {
        daily_limit: 1,
        interval_minutes: 1440,
      }),
    ).rejects.toMatchObject({ status: 409 });
    expect(await configOf(RUNNING)).toEqual(CONFIG);
  });

  it("the raw update also rejects campaigns that are not paused", async () => {
    const { rows } = await pool.query(AJUSTE_DE_RITMO_SQL, [ORG, RUNNING, 1, 1440]);
    expect(rows).toHaveLength(0);
    expect(await configOf(RUNNING)).toEqual(CONFIG);
  });

  it("draft without configuration: 409 and the configuration remains null", async () => {
    await expect(
      adjustPace(pool as unknown as pg.Pool, ORG, DRAFT, {
        daily_limit: 5,
        interval_minutes: 30,
      }),
    ).rejects.toMatchObject({ status: 409 });
    expect(await configOf(DRAFT)).toBeNull();
  });

  it("raw update refuses paused campaign WITHOUT configuration — `null || jsonb` would delete everything", async () => {
    const { rows } = await pool.query(AJUSTE_DE_RITMO_SQL, [ORG, PAUSED_WITHOUT_CONFIG, 5, 30]);
    expect(rows).toHaveLength(0);
    expect(await configOf(PAUSED_WITHOUT_CONFIG)).toBeNull();
  });

  it("the other organization's campaign continues at its own pace", async () => {
    expect((await configOf(OTHER_ORG))?.interval_minutes).toBe(9);
  });
});
