import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";

const CONTAINER = process.env.TEST_DB_CONTAINER;

function sql(query: string): string {
  if (!CONTAINER) {
    throw new Error("TEST_DB_CONTAINER missing — run via `pnpm test:db`.");
  }
  return execFileSync(
    "docker",
    [
      "exec",
      "-i",
      CONTAINER,
      "psql",
      "-U",
      "postgres",
      "-d",
      "postgres",
      "-qtA",
      "-v",
      "ON_ERROR_STOP=1",
      "-f",
      "-",
    ],
    { input: query, encoding: "utf8" },
  ).trim();
}

describe("English schema & multi-tenant RLS invariants", () => {
  it("applies supabase/baseline.sql idempotently twice", () => {
    const count = Number(sql("select count(*) from test_db.aplicacoes_do_baseline;"));
    expect(count).toBeGreaterThanOrEqual(2);
  });

  it("exposes all core English tables in public schema", () => {
    const expected = [
      "organizations",
      "user_organizations",
      "contacts",
      "conversations",
      "messages",
      "crm_pipelines",
      "crm_stages",
      "crm_leads",
      "requests",
      "ai_agents",
      "ai_agent_versions",
      "channel_sessions",
      "event_log",
      "job_queue",
      "platform_settings",
      "history_imports",
    ];
    const rows = sql(
      `select table_name from information_schema.tables where table_schema = 'public' and table_name in (${expected
        .map((t) => `'${t}'`)
        .join(",")}) order by table_name;`,
    )
      .split(/\r?\n/)
      .filter(Boolean);
    expect(rows).toEqual([...expected].sort());
  });

  it("enables RLS on core tenant-aware tables", () => {
    const tenantTables = [
      "contacts",
      "conversations",
      "messages",
      "crm_pipelines",
      "crm_stages",
      "crm_leads",
      "requests",
      "ai_agents",
      "ai_agent_versions",
      "channel_sessions",
      "history_imports",
    ];
    const disabled = sql(
      `select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public'
         and c.relname in (${tenantTables.map((t) => `'${t}'`).join(",")})
         and not c.relrowsecurity;`,
    );
    expect(disabled).toBe("");
  });

  it("enforces cross-tenant RLS isolation between Org A and Org B", () => {
    const ORG_A = "11111111-1111-4111-8111-111111111111";
    const ORG_B = "22222222-2222-4222-8222-222222222222";
    const USER_A = "aaaa1111-1111-4111-8111-111111111111";
    const USER_B = "bbbb2222-2222-4222-8222-222222222222";
    const CONTACT_A = "cccc1111-1111-4111-8111-111111111111";

    sql(`
      insert into auth.users (id, email) values
        ('${USER_A}', 'a@tenant-a.test'),
        ('${USER_B}', 'b@tenant-b.test')
      on conflict (id) do nothing;

      insert into public.organizations (id, display_name, legal_name, slug) values
        ('${ORG_A}', 'Tenant A', 'Tenant A LLC', 'tenant-a-rls'),
        ('${ORG_B}', 'Tenant B', 'Tenant B LLC', 'tenant-b-rls')
      on conflict (id) do nothing;

      insert into public.user_organizations (user_id, organization_id, role) values
        ('${USER_A}', '${ORG_A}', 'admin'),
        ('${USER_B}', '${ORG_B}', 'admin')
      on conflict do nothing;

      insert into public.contacts (id, organization_id, name, phone_number) values
        ('${CONTACT_A}', '${ORG_A}', 'Secret Contact A', '+919999000001')
      on conflict (id) do nothing;
    `);

    const seenByA = sql(`
      begin;
      set local role authenticated;
      select set_config('request.jwt.claims', '{"sub":"${USER_A}","role":"authenticated"}', true);
      select count(*) from public.contacts where id = '${CONTACT_A}';
      commit;
    `)
      .split(/\r?\n/)
      .at(-1);

    const seenByB = sql(`
      begin;
      set local role authenticated;
      select set_config('request.jwt.claims', '{"sub":"${USER_B}","role":"authenticated"}', true);
      select count(*) from public.contacts where id = '${CONTACT_A}';
      commit;
    `)
      .split(/\r?\n/)
      .at(-1);

    expect(seenByA).toBe("1");
    expect(seenByB).toBe("0");
  });

  it("blocks anon from executing sensitive SECURITY DEFINER RPCs", () => {
    const anonCanActivate = sql(
      "select has_function_privilege('anon', 'public.activate_kb_version(uuid,uuid)', 'execute');",
    );
    expect(anonCanActivate).toBe("f");
  });
});
