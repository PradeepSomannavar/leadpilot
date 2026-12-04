import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { readOrganizationLayers } from "@/lib/agent-engine/guardrails/camadas-da-org";

const container = process.env.TEST_DB_CONTAINER;
if (!container) {
  throw new Error("TEST_DB_CONTAINER not set — rode via `pnpm test:db` (scripts/test-db.sh)");
}

const PORT = Number(process.env.TEST_DB_PORT ?? 54329);
const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${PORT}/postgres`,
  max: 2,
});

const ORG = "0be7a70c-0000-4000-8000-000000000001";
const ORG_B = "0be7a70c-0000-4000-8000-000000000002";

beforeAll(async () => {
  for (const [id, slug] of [
    [ORG, "org-camadas-a"],
    [ORG_B, "org-camadas-b"],
  ] as const) {
    await pool.query(
      `insert into organizations (id, slug, legal_name, display_name)
       values ($1, $2, 'Org Camadas', 'Org Camadas') on conflict (id) do nothing`,
      [id, slug],
    );
  }


  const { rows } = await pool.query<{ n: string }>(
    `select count(*)::text as n from organizations where id in ($1, $2)`,
    [ORG, ORG_B],
  );
  if (rows[0]?.n !== "2") throw new Error(`fixture não chegou ao banco da porta ${PORT}`);
});

beforeEach(async () => {
  await pool.query(`delete from org_guardrail_layers where organization_id in ($1, $2)`, [ORG, ORG_B]);
});

afterAll(async () => {
  await pool.query(`delete from organizations where id in ($1, $2)`, [ORG, ORG_B]);
  await pool.end();
});

describe("schema of security layers by organization", () => {
  it("the table exists and the key is (organization, layer)", async () => {
    const { rows } = await pool.query<{ cols: string }>(
      `select string_agg(a.attname, ',' order by a.attnum) as cols
         from pg_constraint c
         join unnest(c.conkey) k(attnum) on true
         join pg_attribute a on a.attrelid = c.conrelid and a.attnum = k.attnum
        where c.conrelid = 'public.org_guardrail_layers'::regclass and c.contype = 'p'`,
    );
    expect(rows[0]?.cols).toBe("organization_id,layer");
  });

  it("RLS is ON and both policies exist (org-flat reading + admin writing)", async () => {
    const { rows } = await pool.query<{ rls: boolean; policies: string }>(
      `select c.relrowsecurity as rls,
              coalesce(string_agg(p.polname, ',' order by p.polname), '') as policies
         from pg_class c
         left join pg_policy p on p.polrelid = c.oid
        where c.oid = 'public.org_guardrail_layers'::regclass
        group by c.relrowsecurity`,
    );
    expect(rows[0]?.rls, "tabela tenant-aware com RLS desligada é vazamento entre clientes").toBe(true);
    expect(rows[0]?.policies).toContain("org_guardrail_layers_select");
    expect(
      rows[0]?.policies,
      "sem a policy de escrita com gate de papel, o `admin` da rota volta a ser " +
        "contornável pelo PostgREST com a anon key — um `viewer` desliga a camada " +
        "anti-jailbreak da organização, sem auditoria.",
    ).toContain("org_guardrail_layers_admin_write");
    expect(rows[0]?.policies).not.toContain("tenant_isolation_org_guardrail_layers_all");
  });

  it("`layer` has NO CHECK — open vocabulary, on purpose", async () => {


    const { rows } = await pool.query<{ n: string }>(
      `select count(*)::text as n from pg_constraint
        where conrelid = 'public.org_guardrail_layers'::regclass and contype = 'c'`,
    );
    expect(rows[0]?.n).toBe("0");
  });

  it("the same layer cannot have two truths in the same organization", async () => {
    await pool.query(
      `insert into org_guardrail_layers (organization_id, layer, enabled) values ($1, 'jailbreak', true)`,
      [ORG],
    );
    await expect(
      pool.query(
        `insert into org_guardrail_layers (organization_id, layer, enabled) values ($1, 'jailbreak', false)`,
        [ORG],
      ),
    ).rejects.toThrow(/duplicate key|unique/i);
  });

  it("without line, reading returns UNCHOSEN — not `false`", async () => {


    expect(await readOrganizationLayers(pool, ORG)).toEqual({
      promessa_semantica: null,
      jailbreak: null,
      afirmacao_clinica: null,
    });
  });

  it("the choice crosses, and `false` chosen does not become `null`", async () => {
    await pool.query(
      `insert into org_guardrail_layers (organization_id, layer, enabled)
       values ($1, 'promessa_semantica', false), ($1, 'jailbreak', true)`,
      [ORG],
    );
    expect(await readOrganizationLayers(pool, ORG)).toEqual({
      promessa_semantica: false,
      jailbreak: true,
      afirmacao_clinica: null,
    });
  });

  it("the choice of one organization does not leak to the other", async () => {
    await pool.query(
      `insert into org_guardrail_layers (organization_id, layer, enabled) values ($1, 'jailbreak', false)`,
      [ORG],
    );
    expect(await readOrganizationLayers(pool, ORG_B)).toEqual({
      promessa_semantica: null,
      jailbreak: null,
      afirmacao_clinica: null,
    });
  });

  it("unknown layer in the line is ignored, does not drop the reading", async () => {


    await pool.query(
      `insert into org_guardrail_layers (organization_id, layer, enabled) values ($1, 'camada_do_futuro', true)`,
      [ORG],
    );
    expect(await readOrganizationLayers(pool, ORG)).toEqual({
      promessa_semantica: null,
      jailbreak: null,
      afirmacao_clinica: null,
    });
  });
});
