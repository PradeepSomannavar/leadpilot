import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { Pool } from "pg";
import { TETO_NOME_DE_SESSAO_WAHA } from "../../lib/channels/nome-da-sessao";

if (!process.env.TEST_DB_CONTAINER) throw new Error("Rode via pnpm test:db");
const pool = new Pool({ connectionString: `postgresql://postgres:postgres@127.0.0.1:${process.env.TEST_DB_PORT}/postgres` });
afterAll(() => pool.end());


const NAME_OLD = `org_${randomUUID().replaceAll("-", "")}_${randomUUID().replaceAll("-", "")}`;

async function newOrg(): Promise<string> {
  const org = randomUUID();
  await pool.query(
    "insert into organizations(id,slug,legal_name,display_name) values($1,$2,'Teto','Teto')",
    [org, org],
  );
  return org;
}

async function insertsChannel(org: string, name: string): Promise<void> {
  await pool.query(
    "insert into channel_sessions(organization_id,waha_session_name,status,webhook_secret_encrypted) values($1,$2,'STARTING',decode('00','hex'))",
    [org, name],
  );
}


async function refusalOfDatabase(run: () => Promise<unknown>): Promise<string> {
  try {
    await run();
  } catch (error) {
    const e = error as { code?: string; message?: string };
    return `${e.code}:${e.message}`;
  }
  throw new Error("esperava recusa do banco e a escrita passou");
}

describe("bank refuses WAHA session name above ceiling", () => {
  it("the ceiling is the same 54 that the code uses", () => {
    expect(TETO_NOME_DE_SESSAO_WAHA).toBe(54);
  });

  it("54 passes, 55 falls — the limit is inclusive equal to WAHA's @MaxLength", async () => {
    const org = await newOrg();
    await insertsChannel(org, "x".repeat(TETO_NOME_DE_SESSAO_WAHA));
    const refusal = await refusalOfDatabase(() => insertsChannel(org, "x".repeat(TETO_NOME_DE_SESSAO_WAHA + 1)));
    expect(refusal).toContain("22023");
    expect(refusal).toContain("waha_session_name_acima_do_teto");
    expect(refusal).toContain("no máximo 54");
  });

  it("the new name of the generator (45) continues to enter — the refusal does not take the real path", async () => {
    const org = await newOrg();
    const name = `org_${org.replaceAll("-", "").slice(0, 8)}_${randomUUID().replaceAll("-", "")}`;
    expect(name).toHaveLength(45);
    expect(name.length).toBeLessThanOrEqual(TETO_NOME_DE_SESSAO_WAHA);
    await insertsChannel(org, name);
  });
});

describe("existing installation with old name does not break", () => {
  it("the 69 line that 0232 did not rename is still updatable", async () => {
    const org = await newOrg();
    expect(NAME_OLD).toHaveLength(69);

    await pool.query("alter table public.channel_sessions disable trigger trg_teto_nome_de_sessao_waha");
    try {
      await insertsChannel(org, NAME_OLD);
    } finally {
      await pool.query("alter table public.channel_sessions enable trigger trg_teto_nome_de_sessao_waha");
    }


    await pool.query(
      "update channel_sessions set status='FAILED', status_reason='connection_repair_required' where organization_id=$1 and waha_session_name=$2",
      [org, NAME_OLD],
    );
    const after = await pool.query(
      "select waha_session_name, status from channel_sessions where organization_id=$1 and waha_session_name=$2",
      [org, NAME_OLD],
    );
    expect(after.rows[0].waha_session_name).toBe(NAME_OLD);
    expect(after.rows[0].status).toBe("FAILED");



    const toTop = await refusalOfDatabase(() =>
      pool.query(
        "update channel_sessions set waha_session_name=$3 where organization_id=$1 and waha_session_name=$2",
        [org, NAME_OLD, `org_${randomUUID().replaceAll("-", "")}_${randomUUID().replaceAll("-", "")}`],
      ),
    );
    expect(toTop).toContain("22023");
    expect(toTop).toContain("waha_session_name_acima_do_teto");


    const healed = `org_${org.replaceAll("-", "").slice(0, 8)}_${randomUUID().replaceAll("-", "")}`;
    await pool.query(
      "update channel_sessions set waha_session_name=$3 where organization_id=$1 and waha_session_name=$2",
      [org, NAME_OLD, healed],
    );
    const row = await pool.query(
      "select waha_session_name from channel_sessions where organization_id=$1 and id=(select id from channel_sessions where organization_id=$1 limit 1)",
      [org],
    );
    expect(row.rows[0].waha_session_name).toBe(healed);
  });
});
