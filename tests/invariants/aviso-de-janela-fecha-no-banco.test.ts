import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import pg from "pg";

import {
  avisarJanelaFechada,
  resolverAvisoDeJanela,
  REF_KIND_JANELA,
} from "@/lib/agent-engine/pacing/aviso-de-janela";

const container = process.env.TEST_DB_CONTAINER;
if (!container) {
  throw new Error("TEST_DB_CONTAINER not set — rode via `pnpm test:db` (scripts/test-db.sh)");
}

const PORT = Number(process.env.TEST_DB_PORT ?? 54329);
const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${PORT}/postgres`,
  max: 2,
});

const ORG = "7a11e1a0-0000-4000-8000-000000000001";

const ORGNEIGHBOR = "7a11e1a0-0000-4000-8000-000000000002";
const CHANNEL = "7a11e1a0-0000-4000-8000-00000000000a";


const BASE = {
  channelSessionId: CHANNEL,
  abertura: new Date("2026-08-31T10:00:00.000Z"),
  janela: "7h-22h",
  timezone: "America/Sao_Paulo",
  domingoDesligado: true,
};

async function noticesOf(org: string) {
  const { rows } = await pool.query<{
    status: string;
    resolved_at: string | null;
    kind: string;
    severity: string;
    title: string;
  }>(
    `select status, resolved_at, kind, severity, title
       from agent_inbox_items
      where organization_id = $1 and ref_kind = $2 and ref_id = $3
      order by created_at`,
    [org, REF_KIND_JANELA, CHANNEL],
  );
  return rows;
}

async function countNotices(org: string) {
  const { rows } = await pool.query<{ n: string }>(
    `select count(*)::text as n
       from agent_inbox_items
      where organization_id = $1 and ref_kind = $2 and ref_id = $3`,
    [org, REF_KIND_JANELA, CHANNEL],
  );
  return Number(rows[0]!.n);
}

beforeAll(async () => {
  for (const [id, slug] of [
    [ORG, "org-janela-invariante"],
    [ORGNEIGHBOR, "org-janela-invariante-vizinha"],
  ] as const) {
    await pool.query(
      `insert into organizations (id, slug, legal_name, display_name)
       values ($1, $2, 'Org Janela LTDA', 'Org Janela')
       on conflict (id) do nothing`,
      [id, slug],
    );
  }
});

beforeEach(async () => {
  await pool.query("delete from agent_inbox_items where organization_id = any($1::uuid[])", [
    [ORG, ORGNEIGHBOR],
  ]);
});

afterAll(async () => {
  await pool.query("delete from agent_inbox_items where organization_id = any($1::uuid[])", [
    [ORG, ORGNEIGHBOR],
  ]);
  await pool.query("delete from organizations where id = any($1::uuid[])", [[ORG, ORGNEIGHBOR]]);
  await pool.end();
});

describe("notice of closed submission window, against real bank", () => {
  it("the column that the engine writes EXISTS, is timestamptz and is nullable", async () => {
    const { rows } = await pool.query<{ data_type: string; is_nullable: string }>(
      `select data_type, is_nullable
         from information_schema.columns
        where table_schema = 'public'
          and table_name = 'agent_inbox_items'
          and column_name = 'resolved_at'`,
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]!.data_type).toBe("timestamp with time zone");
    expect(rows[0]!.is_nullable).toBe("YES");
  });

  it("opening records ONE warning, opened and still no resolution stamp", async () => {
    const created = await avisarJanelaFechada(pool, { tenantId: ORG, ...BASE });
    expect(created).toBe(1);

    const notices = await noticesOf(ORG);
    expect(notices).toHaveLength(1);
    expect(notices[0]!.status).toBe("open");
    expect(notices[0]!.resolved_at).toBeNull();


    expect(notices[0]!.kind).toBe("other");
    expect(notices[0]!.severity).toBe("warn");
  });

  it("gust does not turn into a flood: 50 people on Sunday remain A warning", async () => {
    await avisarJanelaFechada(pool, { tenantId: ORG, ...BASE });
    const second = await avisarJanelaFechada(pool, { tenantId: ORG, ...BASE });
    expect(second).toBe(0);
    expect(await countNotices(ORG)).toBe(1);
  });

  it("resolve CARIMBA resolved_at — the loop closes in the database, not just in the SQL string", async () => {


    await avisarJanelaFechada(pool, { tenantId: ORG, ...BASE });

    const resolved = await resolverAvisoDeJanela(pool, {
      tenantId: ORG,
      channelSessionId: CHANNEL,
    });
    expect(resolved).toBe(1);

    const notices = await noticesOf(ORG);
    expect(notices).toHaveLength(1);
    expect(notices[0]!.status).toBe("resolved");
    expect(notices[0]!.resolved_at).not.toBeNull();
  });

  it("resolve WITHOUT anything open does not burst — the hot path of the defect", async () => {
    await expect(
      resolverAvisoDeJanela(pool, { tenantId: ORG, channelSessionId: CHANNEL }),
    ).resolves.toBe(0);
  });

  it("the loop reopens: window closes again the next day and there is a new warning", async () => {


    await avisarJanelaFechada(pool, { tenantId: ORG, ...BASE });
    await resolverAvisoDeJanela(pool, { tenantId: ORG, channelSessionId: CHANNEL });

    expect(await avisarJanelaFechada(pool, { tenantId: ORG, ...BASE })).toBe(1);

    const notices = await noticesOf(ORG);
    expect(notices).toHaveLength(2);
    expect(notices.map((a) => a.status)).toEqual(["resolved", "open"]);
  });

  it("a tenant's window does not close neighbor's notice", async () => {


    await avisarJanelaFechada(pool, { tenantId: ORG, ...BASE });
    await avisarJanelaFechada(pool, { tenantId: ORGNEIGHBOR, ...BASE });

    expect(
      await resolverAvisoDeJanela(pool, { tenantId: ORG, channelSessionId: CHANNEL }),
    ).toBe(1);

    expect((await noticesOf(ORG))[0]!.status).toBe("resolved");
    const neighbor = (await noticesOf(ORGNEIGHBOR))[0]!;
    expect(neighbor.status).toBe("open");
    expect(neighbor.resolved_at).toBeNull();
  });
});
