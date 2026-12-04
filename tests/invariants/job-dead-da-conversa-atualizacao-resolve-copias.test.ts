import { readFileSync } from "node:fs";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";

const container = process.env.TEST_DB_CONTAINER;
if (!container) {
  throw new Error("TEST_DB_CONTAINER not set — rode via `pnpm test:db` (scripts/test-db.sh)");
}

const PORT = Number(process.env.TEST_DB_PORT ?? 54329);
const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${PORT}/postgres`,
  max: 1,
});

const ORG = "ed0c0000-0000-4000-8000-00000000002c";
const CONVERSATION = "ed0c0000-0000-4000-8000-0000000000c3";

const LABEL_0538 =
  "-- ---- dedupe do job_dead da conversa atômico: índice único parcial (migration 0538) ----";

function blockOf0538(): string {
  const baseline = readFileSync(join(process.cwd(), "supabase", "baseline.sql"), "utf8");
  const start = baseline.indexOf(LABEL_0538);
  if (start === -1) throw new Error("rótulo da 0538 não encontrado no baseline");
  if (baseline.indexOf(LABEL_0538, start + 1) !== -1)
    throw new Error("rótulo da 0538 repetido no baseline");
  const end = baseline.indexOf("\n-- ---- ", start + LABEL_0538.length);
  return baseline.slice(start, end === -1 ? undefined : end);
}

beforeAll(async () => {
  await pool.query(
    `insert into organizations (id, slug, legal_name, display_name) values ($1, $2::text, $2::text, $2::text)`,
    [ORG, "job-dead-copias"],
  );
});

afterAll(async () => {
  await pool.query(`delete from agent_inbox_items where organization_id = $1`, [ORG]);
  await pool.query(`delete from organizations where id = $1`, [ORG]);
  await pool.end();
});

describe("0538 re-applied on repeated warnings", () => {
  it("The oldest one remains open, the others are resolved, the occurrence record is not touched, and the index is created", async () => {

    const c = await pool.connect();
    try {
      await c.query("begin");
      await c.query("drop index public.agent_inbox_job_dead_conversa_aberto_unico");
      const { rows: ids } = await c.query<{ id: string }>(
        `insert into agent_inbox_items (organization_id, kind, severity, title, body, ref_kind, ref_id, created_at)
         select $1, 'job_dead', 'warn', 'Resposta registrada; atendimento mudou',
                'Motivo: teste', 'conversation', $2, now() - make_interval(mins => 10 - n)
           from generate_series(1, 3) n
          order by n
         returning id`,
        [ORG, CONVERSATION],
      );
      const moreOld = ids[0]!.id;
      const ofJob = (
        await c.query<{ id: string }>(
          `insert into agent_inbox_items (organization_id, kind, severity, title, body, ref_kind, ref_id)
           values ($1, 'job_dead', 'critical', 'Job descartado após esgotar tentativas',
                   'Motivo: teste', 'job_queue', $2)
           returning id`,
          [ORG, CONVERSATION],
        )
      ).rows[0]!.id;

      await c.query(blockOf0538());

      const { rows } = await c.query<{ id: string; status: string; resolved_at: Date | null }>(
        `select id, status, resolved_at from agent_inbox_items
          where organization_id = $1 and kind = 'job_dead' and ref_kind = 'conversation'
          order by created_at`,
        [ORG],
      );
      expect(rows.filter((r) => r.status === "open").map((r) => r.id)).toEqual([moreOld]);
      const resolved = rows.filter((r) => r.status === "resolved");
      expect(resolved, "as cópias foram apagadas em vez de resolvidas").toHaveLength(2);
      expect(resolved.every((r) => r.resolved_at !== null)).toBe(true);

      const registration = await c.query<{ status: string; resolved_at: Date | null }>(
        `select status, resolved_at from agent_inbox_items where id = $1`,
        [ofJob],
      );
      expect(
        registration.rows[0],
        "a passada mexeu no registro de ocorrência da fila (ref_kind fora do grão)",
      ).toMatchObject({ status: "open", resolved_at: null });

      const { rows: idx } = await c.query(
        `select 1 from pg_indexes where schemaname = 'public'
            and indexname = 'agent_inbox_job_dead_conversa_aberto_unico'`,
      );
      expect(idx.length, "o bloco do baseline não recriou o índice").toBe(1);
    } finally {
      await c.query("rollback");
      c.release();
    }
  });
});
