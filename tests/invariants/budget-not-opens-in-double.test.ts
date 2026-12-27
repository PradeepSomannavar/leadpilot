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

const ORG = "ed0c0000-0000-4000-8000-00000000005a";
const ORG_B = "ed0c0000-0000-4000-8000-00000000005b";

async function open(org: string, kind: string): Promise<string | null> {
  const { rows } = await pool.query<{ id: string }>(
    `insert into agent_inbox_items (organization_id, kind, severity, title, body, ref_kind, ref_id)
     values ($1, $2, $3, $4, 'Motivo: teste', 'ai_budget', $1)
     returning id`,
    [
      org,
      kind,
      kind === "budget_exceeded" ? "critical" : "warn",
      kind === "budget_exceeded"
        ? "The AI budget was reached"
        : "O gasto de IA passou do aviso",
    ],
  );
  return rows[0]?.id ?? null;
}

async function attemptOperation(
  org: string,
  kind: string,
): Promise<{ id: string | null; code: string | null }> {
  try {
    return { id: await open(org, kind), code: null };
  } catch (err) {
    return { id: null, code: (err as { code?: string }).code ?? "sem-code" };
  }
}

const countOpen = async (org: string, kind?: string): Promise<number> => {
  const { rows } = await pool.query<{ n: number }>(
    `select count(*)::int as n from agent_inbox_items
      where organization_id = $1
        and kind in ('budget_exceeded','budget_warning')
        and ($2::text is null or kind = $2)
        and status = 'open'`,
    [org, kind ?? null],
  );
  return rows[0]!.n;
};

beforeAll(async () => {
  await pool.query(
    `insert into organizations (id, slug, legal_name, display_name) values ($1, $2::text, $2::text, $2::text)`,
    [ORG, "budget-a"],
  );
  await pool.query(
    `insert into organizations (id, slug, legal_name, display_name) values ($1, $2::text, $2::text, $2::text)`,
    [ORG_B, "budget-b"],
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

describe("budget notices do not open in double", () => {
  it("the second notice of the SAME kind is rejected with 23505, and there is ONE open line left", async () => {
    const first = await attemptOperation(ORG, "budget_exceeded");
    const second = await attemptOperation(ORG, "budget_exceeded");

    expect(
      first.code,
      "o primeiro aviso foi recusado — o índice está barrando o caso legítimo",
    ).toBeNull();
    expect(second.code, "o segundo aviso passou: a corrida do orçamento continua aberta").toBe(
      "23505",
    );
    expect(await countOpen(ORG, "budget_exceeded")).toBe(1);
  });

  it("the key is the PAR (organization, kind): the warning of the threshold coexists with that of the blockage", async () => {
    const ofThreshold = await attemptOperation(ORG, "budget_warning");
    expect(
      ofThreshold.code,
      "o aviso do limiar foi recusado — o índice colapsou os dois kinds num só",
    ).toBeNull();
    expect(await countOpen(ORG, "budget_warning")).toBe(1);
    expect(await countOpen(ORG)).toBe(2);
  });

  it("the lock is by ORGANIZATION — one person’s warning doesn’t silence the neighbor", async () => {
    const ofNeighbor = await attemptOperation(ORG_B, "budget_exceeded");
    expect(ofNeighbor.code, "o índice está global em vez de por organização").toBeNull();
    expect(await countOpen(ORG_B, "budget_exceeded")).toBe(1);
    expect(await countOpen(ORG, "budget_exceeded")).toBe(1);
  });

  it("the warning resolved, the next one opens another — dedupe is not 'never again'", async () => {
    await pool.query(
      `update agent_inbox_items set status = 'resolved', resolved_at = now()
        where organization_id = $1 and kind = 'budget_exceeded' and status = 'open'`,
      [ORG],
    );
    const after = await attemptOperation(ORG, "budget_exceeded");
    expect(
      after.code,
      "o aviso não reabre depois de resolvido — o dedupe virou mordaça",
    ).toBeNull();
    expect(await countOpen(ORG, "budget_exceeded")).toBe(1);
  });

  it("the index is the same as both artifacts: the name that the migration creates is in the applied database", async () => {
    const { rows } = await pool.query<{ indexdef: string }>(
      `select indexdef from pg_indexes
        where schemaname = 'public' and tablename = 'agent_inbox_items'
          and indexname = 'agent_inbox_budget_aberto_unico'`,
    );
    expect(rows.length, "o índice não existe no banco aplicado").toBe(1);
    const def = rows[0]!.indexdef.replace(/\s+/g, " ").toLowerCase();
    expect(def).toContain("unique index");
    expect(def).toContain("(organization_id, kind)");
    expect(def).toContain("status = 'open'::text");
    expect(def).toContain("kind = any (array['budget_exceeded'::text, 'budget_warning'::text])");
  });
});
