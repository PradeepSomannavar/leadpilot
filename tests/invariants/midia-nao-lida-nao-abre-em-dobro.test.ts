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

const ORG = "ed0c0000-0000-4000-8000-00000000000a";
const ORG_B = "ed0c0000-0000-4000-8000-00000000000b";


async function openNotice(org: string, type: string): Promise<string | null> {
  const { rows } = await pool.query<{ id: string }>(
    `insert into agent_inbox_items (organization_id, kind, severity, title, body)
     values ($1, 'midia_nao_lida', 'warn', $2, $3)
     returning id`,
    [org, `O agente não conseguiu ler ${type} que o cliente enviou`, "Motivo: teste"],
  );
  return rows[0]?.id ?? null;
}


async function tryOpen(
  org: string,
  type: string,
): Promise<{ id: string | null; code: string | null }> {
  try {
    return { id: await openNotice(org, type), code: null };
  } catch (err) {
    return { id: null, code: (err as { code?: string }).code ?? "sem-code" };
  }
}

const open = async (org: string): Promise<number> => {
  const { rows } = await pool.query<{ n: number }>(
    `select count(*)::int as n from agent_inbox_items
      where organization_id = $1 and kind = 'midia_nao_lida' and status = 'open'`,
    [org],
  );
  return rows[0]!.n;
};

beforeAll(async () => {
  await pool.query(
    `insert into organizations (id, slug, legal_name, display_name) values ($1, $2::text, $2::text, $2::text)`,
    [ORG, "midia-a"],
  );
  await pool.query(
    `insert into organizations (id, slug, legal_name, display_name) values ($1, $2::text, $2::text, $2::text)`,
    [ORG_B, "midia-b"],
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

describe("unread media warning does not open double", () => {
  it("the second insert from the same organization is rejected with 23505, leaving ONE open line", async () => {


    const first = await tryOpen(ORG, "foto");
    const second = await tryOpen(ORG, "áudio");

    expect(
      first.code,
      "o primeiro aviso foi recusado — o índice está barrando o caso legítimo",
    ).toBeNull();
    expect(second.code, "o segundo aviso passou: a corrida do #880 continua aberta").toBe("23505");
    expect(await open(ORG)).toBe(1);

    const { rows } = await pool.query<{ title: string }>(
      `select title from agent_inbox_items
        where organization_id = $1 and kind = 'midia_nao_lida' and status = 'open'`,
      [ORG],
    );
    expect(rows[0]!.title).toContain("foto");
  });

  it("the lock is by ORGANIZATION — one person’s warning doesn’t silence the neighbor", async () => {
    const ofNeighbor = await tryOpen(ORG_B, "foto");
    expect(ofNeighbor.code, "o índice está global em vez de por organização").toBeNull();
    expect(await open(ORG_B)).toBe(1);
    expect(await open(ORG)).toBe(1);
  });

  it("the warning resolved, the next one opens another — dedupe is not 'never again'", async () => {
    await pool.query(
      `update agent_inbox_items set status = 'resolved', resolved_at = now()
        where organization_id = $1 and kind = 'midia_nao_lida' and status = 'open'`,
      [ORG],
    );
    const after = await tryOpen(ORG, "áudio");
    expect(
      after.code,
      "o aviso não reabre depois de resolvido — o dedupe virou mordaça",
    ).toBeNull();
    expect(await open(ORG)).toBe(1);
  });

  it("the index is the same as both artifacts: the name that the migration creates is in the baseline", async () => {
    const { rows } = await pool.query<{ indexdef: string }>(
      `select indexdef from pg_indexes
        where schemaname = 'public' and tablename = 'agent_inbox_items'
          and indexname = 'agent_inbox_midia_nao_lida_aberto_unico'`,
    );
    expect(rows.length, "o índice não existe no banco aplicado").toBe(1);
    const def = rows[0]!.indexdef.replace(/\s+/g, " ");
    expect(def).toContain("UNIQUE INDEX");
    expect(def).toContain("(organization_id, kind)");
    expect(def).toContain("status = 'open'::text");
    expect(def).toContain("kind = 'midia_nao_lida'::text");
  });
});
