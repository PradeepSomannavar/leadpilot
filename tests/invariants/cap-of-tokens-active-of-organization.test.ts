import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const PORT = process.env.TEST_DB_PORT ?? "54329";
const pool = new pg.Pool({
  connectionString: `postgres://postgres:postgres@127.0.0.1:${PORT}/postgres`,
  max: 4,
});



const ORG = "44800000-0000-4000-8000-000000000448";
const ORG_OTHER = "44800000-0000-4000-8000-000000000449";
const USER = "44800000-0000-4000-8000-000000000450";

let ceiling = 0;

function errorOf(e: unknown): { code?: string; message: string } {
  const err = e as { code?: string; message?: string };
  return { code: err.code, message: err.message ?? String(e) };
}


async function issue(org: string, suffix: string): Promise<{ code?: string; message: string } | null> {
  try {
    await pool.query(
      `insert into public.api_tokens (organization_id, created_by, name, prefix, token_hash, scopes)
       values ($1, $2, $3, $4, decode(md5(random()::text), 'hex'), '["mcp:read"]'::jsonb)`,
      [org, USER, `teto-${suffix}`, `dsk_t${suffix}`],
    );
    return null;
  } catch (e) {
    return errorOf(e);
  }
}

async function active(org: string): Promise<number> {
  const { rows } = await pool.query<{ n: string }>(
    `select count(*)::text as n from public.api_tokens
      where organization_id = $1 and revoked_at is null
        and (expires_at is null or expires_at > now())`,
    [org],
  );
  return Number(rows[0]!.n);
}

beforeAll(async () => {

  await pool.query(`delete from public.api_tokens where organization_id in ($1, $2)`, [ORG, ORG_OTHER]);
  await pool.query(`delete from public.user_organizations where organization_id in ($1, $2)`, [ORG, ORG_OTHER]);
  await pool.query(`delete from public.organizations where id in ($1, $2)`, [ORG, ORG_OTHER]);
  await pool.query(`delete from auth.users where id = $1`, [USER]);
  await pool.query(`insert into auth.users (id, email) values ($1, 'teto-1448@invariant.test')`, [USER]);
  await pool.query(
    `insert into public.organizations (id, slug, legal_name, display_name)
     values ($1, 'teto-1448', 'Teto 1448', 'Teto 1448'),
            ($2, 'teto-1448-b', 'Teto 1448 B', 'Teto 1448 B')`,
    [ORG, ORG_OTHER],
  );


  const { rows } = await pool.query<{ def: string }>(
    `select prosrc as def from pg_proc
      where proname = 'fn_teto_de_tokens_ativos' and pronamespace = 'public'::regnamespace`,
  );
  const beat = /v_teto\s+constant integer :=\s*(\d+)/.exec(rows[0]?.def ?? "");
  if (!beat) throw new Error("fn_teto_de_tokens_ativos não está instalada (ou perdeu v_teto)");
  ceiling = Number(beat[1]);
});

afterAll(async () => {
  await pool.end();
});

describe("cap on active tokens per organization (0415)", () => {
  it("the lock is a BEFORE INSERT trigger and the function is not reachable by REST", async () => {
    const trg = await pool.query<{ tgname: string }>(
      `select tgname from pg_trigger
        where tgrelid = 'public.api_tokens'::regclass and tgname = 'trg_teto_de_tokens_ativos'
          and not tgisinternal`,
    );
    expect(trg.rows.map((r) => r.tgname)).toEqual(["trg_teto_de_tokens_ativos"]);



    for (const role of ["anon", "authenticated"]) {
      const { rows } = await pool.query<{ tem: boolean }>(
        `select has_function_privilege($1, 'public.fn_teto_de_tokens_ativos()', 'execute')::bool as tem`,
        [role],
      );
      expect(rows[0]!.tem, `papel ${role} não pode executar a função`).toBe(false);
    }
    expect(ceiling).toBeGreaterThan(0);
  });

  it("inside the ceiling the emission passes, one by one, until it fills", async () => {
    for (let i = 0; i < ceiling; i++) {
      const error = await issue(ORG, `cheio-${i}`);
      expect(error, `a emissão ${i + 1} de ${ceiling} foi recusada: ${error?.message}`).toBeNull();
    }
    expect(await active(ORG)).toBe(ceiling);
  });

  it("in ceiling+1 the issue is refused with its own message, stating the limit and what to revoke", async () => {
    const error = await issue(ORG, "estouro");
    expect(error?.code, `esperava PT409 e veio ${error?.code}: ${error?.message}`).toBe("PT409");
    expect(error!.message).toContain("Teto de tokens ativos por organização atingido");
    expect(error!.message).toContain(`${ceiling} de ${ceiling}`);
    expect(error!.message).toContain("Revogue um token");
    expect(error!.message).toContain("revogados ou expirados não contam");
    expect(await active(ORG)).toBe(ceiling);
  });

  it("revoking a token immediately frees up space — this is what lets the rotation pass", async () => {
    const { rows } = await pool.query<{ id: string }>(
      `update public.api_tokens set revoked_at = now(), revoked_by = $2
        where id = (select id from public.api_tokens
                     where organization_id = $1 and revoked_at is null
                     order by created_at limit 1)
        returning id`,
      [ORG, USER],
    );
    expect(rows).toHaveLength(1);
    expect(await active(ORG)).toBe(ceiling - 1);

    const error = await issue(ORG, "rotacao");
    expect(error, `rotação legítima recusada: ${error?.message}`).toBeNull();
    expect(await active(ORG)).toBe(ceiling);


    const newEstouro = await issue(ORG, "estouro-depois-da-rotacao");
    expect(newEstouro?.code).toBe("PT409");
  });

  it("expired token also frees up space", async () => {
    await pool.query(
      `update public.api_tokens set expires_at = now() - interval '1 minute'
        where id = (select id from public.api_tokens
                     where organization_id = $1 and revoked_at is null and expires_at is null
                     order by created_at limit 1)`,
      [ORG],
    );
    expect(await active(ORG)).toBe(ceiling - 1);
    const error = await issue(ORG, "depois-do-vencido");
    expect(error, `emissão depois de expirar recusada: ${error?.message}`).toBeNull();
    expect(await active(ORG)).toBe(ceiling);
  });

  it("another organization does not pay the bill for the one on the ceiling", async () => {
    const error = await issue(ORG_OTHER, "outra-org");
    expect(error, `organização alheia recusada: ${error?.message}`).toBeNull();
    expect(await active(ORG_OTHER)).toBe(1);
  });

  it("whoever is already above the ceiling is not knocked down: the lock ONLY refuses insertion", async () => {
    const { rows } = await pool.query<{ n: string }>(
      `update public.api_tokens set name = name || ' (rebatizado)'
        where organization_id = $1 and revoked_at is null
          and (expires_at is null or expires_at > now())
        returning id::text as n`,
      [ORG],
    );
    expect(rows.length).toBe(ceiling);
    expect(await active(ORG)).toBe(ceiling);

    const { rows: visible } = await pool.query<{ n: string }>(
      `select count(*)::text as n from public.api_tokens where organization_id = $1`,
      [ORG],
    );
    expect(Number(visible[0]!.n)).toBeGreaterThanOrEqual(ceiling);
  });

  it("authenticated without EXECUTE still fires the trigger — and refusal is the ceiling, not permission denied", async () => {
    const probe = async (org: string, prefix: string): Promise<{ code?: string; message: string } | null> => {
      const customer = await pool.connect();
      try {
        await customer.query("begin");
        await customer.query("set local role authenticated");
        try {
          await customer.query(
            `insert into public.api_tokens (organization_id, created_by, name, prefix, token_hash, scopes)
             values ($1, $2, $3, $4, decode(md5(random()::text), 'hex'), '[]'::jsonb)`,
            [org, USER, `teto-${prefix}`, prefix],
          );
          return null;
        } catch (e) {
          return errorOf(e);
        }
      } finally {
        await customer.query("rollback").catch(() => undefined);
        customer.release();
      }
    };



    const inCeiling = await probe(ORG, "dsk_tpapel");
    expect(inCeiling?.code, `esperava PT409 e veio ${inCeiling?.code}: ${inCeiling?.message}`).toBe("PT409");



    const control = await probe(ORG_OTHER, "dsk_cpal");
    expect(control, "o controle não deveria passar: a RLS do papel sem JWT nega a linha").not.toBeNull();
    expect(control!.code).not.toBe("PT409");
    expect(control!.code, `esperava recusa de RLS, veio ${control!.code}: ${control!.message}`).toBe("42501");
  });
});
