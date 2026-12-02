import { readFileSync } from "node:fs";
import { join } from "node:path";

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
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

const ORG = "c0de0552-0000-4000-8000-0000000000a1";

const LABEL_0540 =
  "-- ---- dedupe dos avisos de orçamento: índice único parcial (migration 0540) ----";
const LABEL_0583 =
  "-- ---- cobrança do revendedor: o aviso do teto do plano não é calado pelo do orçamento (migration 0583) ----";

function block(label: string): string {
  const baseline = readFileSync(join(process.cwd(), "supabase", "baseline.sql"), "utf8");
  const start = baseline.indexOf(label);
  if (start === -1) throw new Error(`rótulo não encontrado no baseline: ${label}`);
  if (baseline.indexOf(label, start + 1) !== -1) throw new Error(`rótulo repetido: ${label}`);
  const end = baseline.indexOf("\n-- ---- ", start + label.length);
  return baseline.slice(start, end === -1 ? undefined : end);
}

type Customer = Pick<pg.PoolClient, "query">;

async function open(c: Customer, refKind: string | null): Promise<string | null> {
  try {
    await c.query(
      `insert into agent_inbox_items (organization_id, kind, severity, title, body, ref_kind, ref_id)
       values ($1, 'budget_exceeded', 'critical', 'IA parada', 'Motivo: teste', $2, $1)`,
      [ORG, refKind],
    );
    return null;
  } catch (e) {
    return (e as { code?: string }).code ?? "sem_codigo";
  }
}

async function listOpen(c: Customer): Promise<Array<string | null>> {
  const { rows } = await c.query<{ ref_kind: string | null }>(
    `select ref_kind from agent_inbox_items
      where organization_id = $1 and kind = 'budget_exceeded' and status = 'open'
      order by ref_kind nulls first`,
    [ORG],
  );
  return rows.map((r) => r.ref_kind);
}

async function definitions(c: Customer): Promise<Record<string, string>> {
  const { rows } = await c.query<{ indexname: string; indexdef: string }>(
    `select indexname, indexdef from pg_indexes
      where schemaname = 'public' and tablename = 'agent_inbox_items'
        and indexname in ('agent_inbox_budget_aberto_unico', 'agent_inbox_budget_do_plano_aberto_unico')`,
  );
  return Object.fromEntries(rows.map((r) => [r.indexname, r.indexdef.replace(/\s+/g, " ").toLowerCase()]));
}

beforeAll(async () => {
  await pool.query(
    `insert into organizations (id, slug, legal_name, display_name) values ($1, $2::text, $2::text, $2::text)`,
    [ORG, "cobranca-aviso-plano"],
  );
});

beforeEach(async () => {
  await pool.query(`delete from agent_inbox_items where organization_id = $1`, [ORG]);
});

afterAll(async () => {
  await pool.query(`delete from agent_inbox_items where organization_id = $1`, [ORG]);
  await pool.query(`delete from organizations where id = $1`, [ORG]);
  await pool.end();
});

describe("notice of the plan and budget", () => {
  it("open together in the same org, in both orders", async () => {
    expect(await open(pool, "ai_budget")).toBeNull();
    expect(await open(pool, "plano"), "o do orçamento calou o do plano").toBeNull();
    expect(await listOpen(pool)).toEqual(["ai_budget", "plano"]);

    await pool.query(`delete from agent_inbox_items where organization_id = $1`, [ORG]);
    expect(await open(pool, "plano")).toBeNull();
    expect(await open(pool, "ai_budget"), "o do plano calou o do orçamento").toBeNull();
    expect(await listOpen(pool)).toEqual(["ai_budget", "plano"]);
  });

  it("each family continues with one open per org; the old null is from the budget family", async () => {
    expect(await open(pool, "plano")).toBeNull();
    expect(await open(pool, "plano")).toBe("23505");
    expect(await open(pool, null)).toBeNull();
    expect(await open(pool, "ai_budget")).toBe("23505");
    expect(await listOpen(pool)).toEqual([null, "plano"]);
  });
});

describe("the blocks that update.sh re-applies", () => {
  it("0540 does not resolve the open plan notice next to the budget notice", async () => {
    expect(await open(pool, "ai_budget")).toBeNull();
    expect(await open(pool, "plano")).toBeNull();
    await pool.query(block(LABEL_0540));
    expect(await listOpen(pool)).toEqual(["ai_budget", "plano"]);
  });

  it("the 0583 changes the index of the 0540 form and, when reapplied, it does not change", async () => {
    const c = await pool.connect();
    try {
      await c.query("begin");
      await c.query("drop index public.agent_inbox_budget_aberto_unico");
      await c.query("drop index public.agent_inbox_budget_do_plano_aberto_unico");
      await c.query(`create unique index agent_inbox_budget_aberto_unico
        on public.agent_inbox_items (organization_id, kind)
        where status = 'open' and kind in ('budget_exceeded','budget_warning')`);

      expect(await open(c, "ai_budget")).toBeNull();
      await c.query("savepoint s");
      expect(await open(c, "plano")).toBe("23505");
      await c.query("rollback to savepoint s");

      await c.query(block(LABEL_0583));
      const after = await definitions(c);
      expect(after.agent_inbox_budget_aberto_unico).toContain("(organization_id, kind)");
      expect(after.agent_inbox_budget_aberto_unico).toContain("ref_kind is distinct from 'plano'::text");
      expect(after.agent_inbox_budget_do_plano_aberto_unico).toContain("(organization_id)");
      expect(after.agent_inbox_budget_do_plano_aberto_unico).toContain("ref_kind = 'plano'::text");
      expect(await open(c, "plano")).toBeNull();

      const { rows: before } = await c.query<{ oid: string }>(
        `select 'public.agent_inbox_budget_aberto_unico'::regclass::oid::text as oid`,
      );
      await c.query(block(LABEL_0583));
      const { rows: reaplicado } = await c.query<{ oid: string }>(
        `select 'public.agent_inbox_budget_aberto_unico'::regclass::oid::text as oid`,
      );
      expect(reaplicado[0]!.oid, "reaplicar derrubou e recriou o índice").toBe(before[0]!.oid);
    } finally {
      await c.query("rollback");
      c.release();
    }
  });
});
