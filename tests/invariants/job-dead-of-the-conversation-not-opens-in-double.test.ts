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

const ORG = "ed0c0000-0000-4000-8000-00000000002a";
const ORG_B = "ed0c0000-0000-4000-8000-00000000002b";
const CONVERSATION = "ed0c0000-0000-4000-8000-0000000000c1";
const OTHERCONVERSATION = "ed0c0000-0000-4000-8000-0000000000c2";


async function openNotice(
  org: string,
  refId: string,
  refKind = "conversation",
): Promise<string | null> {
  const { rows } = await pool.query<{ id: string }>(
    `insert into agent_inbox_items (organization_id, kind, severity, title, body, ref_kind, ref_id)
     values ($1, 'job_dead', 'warn', 'Resposta registrada; atendimento mudou', 'Motivo: teste', $2, $3)
     returning id`,
    [org, refKind, refId],
  );
  return rows[0]?.id ?? null;
}


async function tryOpen(
  org: string,
  refId: string,
  refKind = "conversation",
): Promise<{ id: string | null; code: string | null }> {
  try {
    return { id: await openNotice(org, refId, refKind), code: null };
  } catch (err) {
    return { id: null, code: (err as { code?: string }).code ?? "sem-code" };
  }
}

const open = async (org: string, refId?: string): Promise<number> => {
  const { rows } = await pool.query<{ n: number }>(
    `select count(*)::int as n from agent_inbox_items
      where organization_id = $1 and kind = 'job_dead' and ref_kind = 'conversation'
        and ($2::uuid is null or ref_id = $2::uuid) and status = 'open'`,
    [org, refId ?? null],
  );
  return rows[0]!.n;
};

beforeAll(async () => {
  await pool.query(
    `insert into organizations (id, slug, legal_name, display_name) values ($1, $2::text, $2::text, $2::text)`,
    [ORG, "job-dead-a"],
  );
  await pool.query(
    `insert into organizations (id, slug, legal_name, display_name) values ($1, $2::text, $2::text, $2::text)`,
    [ORG_B, "job-dead-b"],
  );
});

afterAll(async () => {
  await pool.query(`delete from agent_inbox_items where organization_id in ($1, $2)`, [
    ORG,
    ORG_B,
  ]);
  await pool.query(`delete from organizations where id in ($1, $2)`, [ORG, ORG_B]);
  await pool.end();
});

describe("the response to obsolete case does not open double", () => {
  it("the second warning from the same conversation is rejected with 23505, and there is ONE open line left", async () => {
    const first = await tryOpen(ORG, CONVERSATION);
    const second = await tryOpen(ORG, CONVERSATION);

    expect(
      first.code,
      "o primeiro aviso foi recusado — o índice está barrando o caso legítimo",
    ).toBeNull();
    expect(second.code, "o segundo aviso passou: a corrida do #880 continua aberta").toBe("23505");
    expect(await open(ORG, CONVERSATION)).toBe(1);
  });

  it("the lock is by CONVERSATION — the notice of another conversation from the same organization opens", async () => {
    const other = await tryOpen(ORG, OTHERCONVERSATION);
    expect(other.code, "o índice está por organização em vez de por conversa").toBeNull();
    expect(await open(ORG)).toBe(2);
  });

  it("the lock is by ORGANIZATION — one person’s warning doesn’t silence the neighbor", async () => {
    const ofNeighbor = await tryOpen(ORG_B, CONVERSATION);
    expect(ofNeighbor.code, "o índice está global em vez de por organização").toBeNull();
    expect(await open(ORG_B)).toBe(1);
  });

  it("`job_dead` of job/cron is left out: even ref_id with another ref_kind is not barred", async () => {
    const ofJob = await tryOpen(ORG, CONVERSATION, "job_queue");
    const ofCron = await tryOpen(ORG, CONVERSATION, "cron_jobs");
    expect(ofJob.code, "o índice engoliu o registro de ocorrência da fila").toBeNull();
    expect(ofCron.code, "o índice engoliu o registro de ocorrência do cron").toBeNull();
    expect(await open(ORG, CONVERSATION)).toBe(1);
  });

  it("resolved the warning, the next reply opens another one — dedupe is not 'never again'", async () => {
    await pool.query(
      `update agent_inbox_items set status = 'resolved', resolved_at = now()
        where organization_id = $1 and kind = 'job_dead' and ref_kind = 'conversation'
          and ref_id = $2 and status = 'open'`,
      [ORG, CONVERSATION],
    );
    const after = await tryOpen(ORG, CONVERSATION);
    expect(
      after.code,
      "o aviso não reabre depois de resolvido — o dedupe virou mordaça",
    ).toBeNull();
    expect(await open(ORG, CONVERSATION)).toBe(1);
  });

  it("the index is the same as both artifacts: the name that the migration creates is in the applied database", async () => {
    const { rows } = await pool.query<{ indexdef: string }>(
      `select indexdef from pg_indexes
        where schemaname = 'public' and tablename = 'agent_inbox_items'
          and indexname = 'agent_inbox_job_dead_conversa_aberto_unico'`,
    );
    expect(rows.length, "o índice não existe no banco aplicado").toBe(1);
    const def = rows[0]!.indexdef.replace(/\s+/g, " ");
    expect(def).toContain("UNIQUE INDEX");
    expect(def).toContain("(organization_id, kind, ref_id)");
    expect(def).toContain("status = 'open'::text");
    expect(def).toContain("kind = 'job_dead'::text");
    expect(def).toContain("ref_kind = 'conversation'::text");
  });
});
