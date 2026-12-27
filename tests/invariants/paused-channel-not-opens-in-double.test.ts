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

const ORG = "ca0a0000-0000-4000-8000-00000000005a";
const ORG_B = "ca0a0000-0000-4000-8000-00000000005b";
const CHANNEL_1 = "ca0a0000-0000-4000-8000-0000000000c1";
const CHANNEL_2 = "ca0a0000-0000-4000-8000-0000000000c2";

async function attemptOperation(org: string, channel: string): Promise<string | null> {
  try {
    await pool.query(
      `insert into agent_inbox_items (organization_id, kind, severity, title, body, ref_kind, ref_id)
       values ($1, 'canal_pausado', 'warn', 'Este canal está pausado', 'teste', 'channel_session', $2)`,
      [org, channel],
    );
    return null;
  } catch (err) {
    return (err as { code?: string }).code ?? "sem-code";
  }
}

const open = async (org: string, channel: string): Promise<number> => {
  const { rows } = await pool.query<{ n: number }>(
    `select count(*)::int as n from agent_inbox_items
      where organization_id = $1 and kind = 'canal_pausado' and ref_id = $2 and status = 'open'`,
    [org, channel],
  );
  return rows[0]!.n;
};

beforeAll(async () => {
  for (const [id, slug] of [
    [ORG, "canal-pausado-a"],
    [ORG_B, "canal-pausado-b"],
  ]) {
    await pool.query(
      `insert into organizations (id, slug, legal_name, display_name) values ($1, $2::text, $2::text, $2::text)`,
      [id, slug],
    );
  }
});

afterAll(async () => {
  await pool.query(`delete from agent_inbox_items where organization_id in ($1, $2)`, [
    ORG,
    ORG_B,
  ]);
  await pool.query(`delete from organizations where id in ($1, $2)`, [ORG, ORG_B]);
  await pool.end();
});

describe("the paused channel warning does not open twice", () => {
  it("the second open notice on the SAME channel takes 23505, and there is ONE open line left", async () => {
    expect(await attemptOperation(ORG, CHANNEL_1), "o primeiro aviso foi recusado — CHECK ou índice barra o caso legítimo").toBeNull();
    expect(await attemptOperation(ORG, CHANNEL_1), "o segundo aviso passou: a corrida das duas pausas continua aberta").toBe("23505");
    expect(await open(ORG, CHANNEL_1)).toBe(1);
  });

  it("the key is the CHANNEL: another channel from the same organization opens its", async () => {
    expect(await attemptOperation(ORG, CHANNEL_2), "o índice colapsou canais diferentes num só").toBeNull();
    expect(await open(ORG, CHANNEL_2)).toBe(1);
  });

  it("the lock is by ORGANIZATION", async () => {
    expect(await attemptOperation(ORG_B, CHANNEL_1), "o índice está global em vez de por organização").toBeNull();
    expect(await open(ORG_B, CHANNEL_1)).toBe(1);
  });

  it("resolved the warning, the next break opens another", async () => {
    await pool.query(
      `update agent_inbox_items set status = 'resolved', resolved_at = now()
        where organization_id = $1 and kind = 'canal_pausado' and ref_id = $2 and status = 'open'`,
      [ORG, CHANNEL_1],
    );
    expect(await attemptOperation(ORG, CHANNEL_1), "o aviso não reabre depois de resolvido").toBeNull();
    expect(await open(ORG, CHANNEL_1)).toBe(1);
  });
});
