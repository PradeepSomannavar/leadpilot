import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";

import { AVISO_DO_JEV } from "@/lib/ai/decisao/textos";

const container = process.env.TEST_DB_CONTAINER;
if (!container) {
  throw new Error("TEST_DB_CONTAINER not set — rode via `pnpm test:db` (scripts/test-db.sh)");
}

const PORT = Number(process.env.TEST_DB_PORT ?? 54329);
const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${PORT}/postgres`,
  max: 2,
});

const ORG = "ed0c0000-0000-4000-8000-00000000004a";
const ORG_B = "ed0c0000-0000-4000-8000-00000000004b";
const LEAD_1 = "ed0c0000-0000-4000-8000-0000000000d1";
const LEAD_2 = "ed0c0000-0000-4000-8000-0000000000d2";
const CASE_1 = "ed0c0000-0000-4000-8000-0000000000d3";
const CASE_2 = "ed0c0000-0000-4000-8000-0000000000d4";
const CRED_1 = "ed0c0000-0000-4000-8000-0000000000e1";
const CRED_2 = "ed0c0000-0000-4000-8000-0000000000e2";


const JEV = AVISO_DO_JEV.titulo;

const BALANCE = "The AI is out of balance with the provider";

const TITULO_OF_LEAD = "Espelho de stage no CRM falhou — funil possivelmente inconsistente";

async function open(
  org: string,
  title: string,
  refKind: string | null = null,
  refId: string | null = null,
): Promise<string | null> {
  const { rows } = await pool.query<{ id: string }>(
    `insert into agent_inbox_items (organization_id, kind, severity, title, body, ref_kind, ref_id)
     values ($1, 'other', 'warn', $2, 'Motivo: teste', $3, $4)
     returning id`,
    [org, title, refKind, refId],
  );
  return rows[0]?.id ?? null;
}

async function attemptOperation(
  org: string,
  title: string,
  refKind: string | null = null,
  refId: string | null = null,
): Promise<{ id: string | null; code: string | null }> {
  try {
    return { id: await open(org, title, refKind, refId), code: null };
  } catch (err) {
    return { id: null, code: (err as { code?: string }).code ?? "sem-code" };
  }
}

const countOpen = async (org: string, title: string): Promise<number> => {
  const { rows } = await pool.query<{ n: number }>(
    `select count(*)::int as n from agent_inbox_items
      where organization_id = $1 and kind = 'other' and title = $2 and status = 'open'`,
    [org, title],
  );
  return rows[0]!.n;
};

beforeAll(async () => {
  await pool.query(
    `insert into organizations (id, slug, legal_name, display_name) values ($1, $2::text, $2::text, $2::text)`,
    [ORG, "other-titulo-a"],
  );
  await pool.query(
    `insert into organizations (id, slug, legal_name, display_name) values ($1, $2::text, $2::text, $2::text)`,
    [ORG_B, "other-titulo-b"],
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

describe("title grain `other` warnings do not open double", () => {
  it("Jev's warning (without own ref): the second is rejected with 23505 and there is ONE open line left", async () => {
    const first = await attemptOperation(ORG, JEV);
    const second = await attemptOperation(ORG, JEV);

    expect(
      first.code,
      "o primeiro aviso foi recusado — o índice está barrando o caso legítimo",
    ).toBeNull();
    expect(second.code, "o segundo aviso passou: a corrida do Jev continua aberta").toBe("23505");
    expect(await countOpen(ORG, JEV)).toBe(1);
  });

  it("the balance notice: the key is the TITLE — two different credentials do not open two", async () => {
    const first = await attemptOperation(ORG, BALANCE, "ai_provider_credential", CRED_1);
    const second = await attemptOperation(ORG, BALANCE, "ai_provider_credential", CRED_2);

    expect(first.code, "o primeiro aviso de saldo foi recusado").toBeNull();
    expect(
      second.code,
      "a segunda credencial abriu um segundo aviso: o índice está por ref em vez de por título",
    ).toBe("23505");
    expect(await countOpen(ORG, BALANCE)).toBe(1);
  });

  it("control: OWN grain warnings (ref `lead`) coexist with the SAME title", async () => {
    const ofFirst = await attemptOperation(ORG, TITULO_OF_LEAD, "lead", LEAD_1);
    const ofSecond = await attemptOperation(ORG, TITULO_OF_LEAD, "lead", LEAD_2);

    expect(
      ofFirst.code,
      "o primeiro aviso de lead foi recusado — o índice invadiu o grão de ref própria",
    ).toBeNull();
    expect(
      ofSecond.code,
      "o aviso do segundo lead foi recusado: um índice por (organização, título) apagaria sinal legítimo",
    ).toBeNull();
    expect(await countOpen(ORG, TITULO_OF_LEAD)).toBe(2);
  });

  it("control: ref `agent_case` is also outside the title grain", async () => {
    const first = await attemptOperation(ORG, "The AI asked the team for help", "agent_case", CASE_1);
    const second = await attemptOperation(ORG, "The AI asked the team for help", "agent_case", CASE_2);

    expect(first.code).toBeNull();
    expect(second.code).toBeNull();
    expect(await countOpen(ORG, "The AI asked the team for help")).toBe(2);
  });

  it("the lock is due to ORGANIZATION — Jev's warning of one doesn't shut up the neighbor", async () => {
    const ofNeighbor = await attemptOperation(ORG_B, JEV);
    expect(ofNeighbor.code, "o índice está global em vez de por organização").toBeNull();
    expect(await countOpen(ORG_B, JEV)).toBe(1);
  });

  it("the warning resolved, the next one opens another — dedupe is not 'never again'", async () => {
    await pool.query(
      `update agent_inbox_items set status = 'resolved', resolved_at = now()
        where organization_id = $1 and kind = 'other' and title = $2 and status = 'open'`,
      [ORG, JEV],
    );
    const after = await attemptOperation(ORG, JEV);
    expect(
      after.code,
      "o aviso do Jev não reabre depois de resolvido — o dedupe virou mordaça",
    ).toBeNull();
    expect(await countOpen(ORG, JEV)).toBe(1);
  });

  it("the index is the same as both artifacts: the name that the migration creates is in the applied database", async () => {
    const { rows } = await pool.query<{ indexdef: string }>(
      `select indexdef from pg_indexes
        where schemaname = 'public' and tablename = 'agent_inbox_items'
          and indexname = 'agent_inbox_other_por_titulo_aberto_unico'`,
    );
    expect(rows.length, "o índice não existe no banco aplicado").toBe(1);
    const def = rows[0]!.indexdef.replace(/\s+/g, " ").toLowerCase();
    expect(def).toContain("unique index");
    expect(def).toContain("(organization_id, kind, title)");
    expect(def).toContain("status = 'open'::text");
    expect(def).toContain("kind = 'other'::text");
    expect(def).toContain("ref_kind is null");
    expect(def).toContain("ref_kind = 'ai_provider_credential'::text");
  });
});
