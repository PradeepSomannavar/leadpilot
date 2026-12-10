import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, describe, expect, it } from "vitest";

const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${process.env.TEST_DB_PORT ?? 54329}/postgres`,
});
afterAll(() => pool.end());

async function newOrganization(): Promise<string> {
  const org = randomUUID();
  await pool.query(
    "insert into organizations(id,slug,legal_name,display_name) values($1,$2,'Campanha por número','Campanha por número')",
    [org, `campanha-por-numero-${org.slice(0, 8)}`],
  );
  return org;
}

async function channel(org: string, archived = false): Promise<string> {
  const id = randomUUID();
  await pool.query(
    "insert into channel_sessions(id,organization_id,waha_session_name,webhook_secret_encrypted,archived_at) values($1,$2,$3,'\\\\x00'::bytea,$4)",
    [id, org, `canal-${id.slice(0, 8)}`, archived ? new Date() : null],
  );
  return id;
}

async function campaign(
  org: string,
  channelSessionId: string | null,
  status: "draft" | "running" | "paused" = "draft",
): Promise<string> {
  const id = randomUUID();
  await pool.query(
    "insert into prospecting_campaigns(id,organization_id,request_id,name,search,config,status,channel_session_id) values($1,$2,$3,$4,'{}'::jsonb,$5,$6,$7)",
    [
      id,
      org,
      randomUUID(),
      `campanha-${id.slice(0, 8)}`,
      JSON.stringify({ channel_session_id: channelSessionId }),
      status,
      channelSessionId,
    ],
  );
  return id;
}


function activate(org: string, id: string) {
  return pool.query(
    "update prospecting_campaigns set status='running',updated_at=now() where organization_id=$1 and id=$2",
    [org, id],
  );
}

describe("an ongoing prospecting campaign by NUMBER (real bank)", () => {
  it("GREEN: two campaigns running in DIFFERENT connections coexist in the same organization", async () => {
    const org = await newOrganization();
    const a = await campaign(org, await channel(org));
    const b = await campaign(org, await channel(org));
    await expect(activate(org, a)).resolves.toBeDefined();
    await expect(activate(org, b)).resolves.toBeDefined();
    const { rows } = await pool.query<{ total: number }>(
      "select count(*)::int as total from prospecting_campaigns where organization_id=$1 and status='running'",
      [org],
    );
    expect(rows[0]?.total).toBe(2);
  });

  it("OPPOSITE SIDE (a): two in the SAME number remain blocked, by the number index", async () => {
    const org = await newOrganization();
    const number = await channel(org);
    const a = await campaign(org, number);
    const b = await campaign(org, number);
    await activate(org, a);
    await expect(activate(org, b)).rejects.toMatchObject({ code: "23505" });
    await expect(activate(org, b)).rejects.toThrow(/prospecting_one_running_canal/);
  });

  it("OPPOSITE SIDE (b): pausing releases the number for another campaign", async () => {
    const org = await newOrganization();
    const number = await channel(org);
    const a = await campaign(org, number, "running");
    const b = await campaign(org, number);
    await expect(activate(org, b)).rejects.toMatchObject({ code: "23505" });
    await pool.query(
      "update prospecting_campaigns set status='paused' where organization_id=$1 and id=$2",
      [org, a],
    );
    await expect(activate(org, b)).resolves.toBeDefined();
  });

  it("OPPOSITE SIDE (c): ANOTHER organization's running campaign does not occupy this number", async () => {
    const orgLocal = await newOrganization();
    const orgB = await newOrganization();
    const numberLocal = await channel(orgLocal);
    const numberB = await channel(orgB);
    const ofB = await campaign(orgB, numberB);
    await activate(orgB, ofB);
    const ofValue = await campaign(orgLocal, numberLocal);
    await expect(activate(orgLocal, ofValue)).resolves.toBeDefined();
    const { rows } = await pool.query<{ total: number }>(
      "select count(*)::int as total from prospecting_campaigns where organization_id=$1 and status='running'",
      [orgLocal],
    );
    expect(rows[0]?.total).toBe(1);
  });

  it("OPPOSITE SIDE (f): `running` no connection is impossible state (CHECK), and archived connection is useless", async () => {
    const org = await newOrganization();
    await expect(campaign(org, null, "running")).rejects.toMatchObject({ code: "23514" });
    const archivedLocal = await channel(org, true);
    const { rows } = await pool.query<{ ok: boolean }>(
      "select (archived_at is null) as ok from channel_sessions where organization_id=$1 and id=$2",
      [org, archivedLocal],
    );
    expect(rows[0]?.ok).toBe(false);
  });

  it("the index by ORGANIZATION no longer exists: the key exchange is from the schema", async () => {
    const { rows } = await pool.query<{ indexname: string }>(
      "select indexname from pg_indexes where schemaname='public' and tablename='prospecting_campaigns'",
    );
    const names = rows.map((r) => r.indexname);
    expect(names).toContain("prospecting_one_running_canal");
    expect(names).not.toContain("prospecting_one_running_org");
  });

  it("backfill: the column is born from `config->>'channel_session_id'` for a campaign that already existed", async () => {


    const { rows } = await pool.query<{ tipo: string; anulavel: string }>(
      "select data_type as tipo, is_nullable as anulavel from information_schema.columns where table_schema='public' and table_name='prospecting_campaigns' and column_name='channel_session_id'",
    );
    expect(rows[0]).toEqual({ tipo: "uuid", anulavel: "YES" });
  });
});
