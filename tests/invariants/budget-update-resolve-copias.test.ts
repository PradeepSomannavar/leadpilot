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

const ORG = "ed0c0000-0000-4000-8000-00000000005c";

const LABEL_0540 =
  "-- ---- dedupe dos avisos de orçamento: índice único parcial (migration 0540) ----";

function blockOf0540(): string {
  const baseline = readFileSync(join(process.cwd(), "supabase", "baseline.sql"), "utf8");
  const start = baseline.indexOf(LABEL_0540);
  if (start === -1) throw new Error("rótulo da 0540 não encontrado no baseline");
  if (baseline.indexOf(LABEL_0540, start + 1) !== -1)
    throw new Error("rótulo da 0540 repetido no baseline");
  const end = baseline.indexOf("\n-- ---- ", start + LABEL_0540.length);
  return baseline.slice(start, end === -1 ? undefined : end);
}

beforeAll(async () => {
  await pool.query(
    `insert into organizations (id, slug, legal_name, display_name) values ($1, $2::text, $2::text, $2::text)`,
    [ORG, "budget-copias"],
  );
});

afterAll(async () => {
  await pool.query(`delete from agent_inbox_items where organization_id = $1`, [ORG]);
  await pool.query(`delete from organizations where id = $1`, [ORG]);
  await pool.end();
});

describe("to 0540 re-applied on repeated warnings", () => {
  it("The oldest of each kind remains open, the others are resolved, and the rest are not touched", async () => {

    const c = await pool.connect();
    try {
      await c.query("begin");
      await c.query("drop index public.agent_inbox_budget_aberto_unico");
      const { rows: notices } = await c.query<{ id: string }>(
        `insert into agent_inbox_items (organization_id, kind, severity, title, body, ref_kind, ref_id, created_at)
         select $1, 'budget_warning', 'warn', 'O gasto de IA passou do aviso ' || n,
                'Motivo: teste', 'ai_budget', $1, now() - make_interval(mins => 10 - n)
           from generate_series(1, 3) n
          order by n
         returning id`,
        [ORG],
      );
      const moreOldOfThreshold = notices[0]!.id;
      const { rows: blocks } = await c.query<{ id: string }>(
        `insert into agent_inbox_items (organization_id, kind, severity, title, body, ref_kind, ref_id, created_at)
         select $1, 'budget_exceeded', 'critical', 'O orçamento de IA foi atingido ' || n,
                'Motivo: teste', 'ai_budget', $1, now() - make_interval(mins => 10 - n)
           from generate_series(1, 2) n
          order by n
         returning id`,
        [ORG],
      );
      const moreOldOfLock = blocks[0]!.id;
      const ofOtherKind = (
        await c.query<{ id: string }>(
          `insert into agent_inbox_items (organization_id, kind, severity, title, body)
           values ($1, 'midia_nao_lida', 'warn', 'O agente não conseguiu ler a mídia', 'Motivo: teste')
           returning id`,
          [ORG],
        )
      ).rows[0]!.id;

      await c.query(blockOf0540());

      const { rows: threshold } = await c.query<{
        id: string;
        status: string;
        resolved_at: Date | null;
      }>(
        `select id, status, resolved_at from agent_inbox_items
          where organization_id = $1 and kind = 'budget_warning' order by created_at`,
        [ORG],
      );
      expect(threshold.filter((r) => r.status === "open").map((r) => r.id)).toEqual([
        moreOldOfThreshold,
      ]);
      expect(threshold.filter((r) => r.status === "resolved")).toHaveLength(2);
      expect(
        threshold.filter((r) => r.status === "resolved").every((r) => r.resolved_at !== null),
      ).toBe(true);

      const { rows: lock } = await c.query<{
        id: string;
        status: string;
        resolved_at: Date | null;
      }>(
        `select id, status, resolved_at from agent_inbox_items
          where organization_id = $1 and kind = 'budget_exceeded' order by created_at`,
        [ORG],
      );
      expect(lock.filter((r) => r.status === "open").map((r) => r.id)).toEqual([
        moreOldOfLock,
      ]);
      expect(lock.filter((r) => r.status === "resolved")).toHaveLength(1);
      expect(
        lock.filter((r) => r.status === "resolved").every((r) => r.resolved_at !== null),
      ).toBe(true);

      const other = await c.query<{ status: string }>(
        `select status from agent_inbox_items where id = $1`,
        [ofOtherKind],
      );
      expect(other.rows[0]!.status, "a passada mexeu num kind fora do escopo").toBe("open");

      const { rows: idx } = await c.query(
        `select 1 from pg_indexes where schemaname = 'public'
            and indexname = 'agent_inbox_budget_aberto_unico'`,
      );
      expect(idx.length, "o bloco do baseline não recriou o índice").toBe(1);
    } finally {
      await c.query("rollback");
      c.release();
    }
  });
});
