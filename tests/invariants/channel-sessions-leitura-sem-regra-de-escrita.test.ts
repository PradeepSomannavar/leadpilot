import { execFileSync } from "node:child_process";
import { beforeAll, describe, expect, it } from "vitest";

const container = process.env.TEST_DB_CONTAINER;
if (!container) {
  throw new Error("TEST_DB_CONTAINER not set — run this suite via `pnpm test:db` (scripts/test-db.sh)");
}
const containerName: string = container;

function sql(script: string): string {
  return execFileSync(
    "docker",
    ["exec", "-i", containerName, "psql", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-tA", "-f", "-"],
    { input: script, encoding: "utf8" },
  ).trim();
}


function user(userId: string, command: string): string {
  const out = sql(`
    set role authenticated;
    select set_config('request.jwt.claims', '{"sub":"${userId}"}', false);
    ${command}
  `);
  return out.split("\n").at(-1) ?? "";
}

const ORG = "cccccccc-0000-4000-8000-000000003202";
const OTHER = "dddddddd-0000-4000-8000-000000003202";
const ADMIN = "cccccccc-1111-4000-8000-000000003202";
const AGENT = "cccccccc-2222-4000-8000-000000003202";
const OF_OUT = "dddddddd-1111-4000-8000-000000003202";
const SESSION = "cccccccc-3333-4000-8000-000000003202";

beforeAll(() => {

  sql(`
    insert into auth.users (id, email) values
      ('${ADMIN}', 'cs3202-admin@invariant.test'),
      ('${AGENT}', 'cs3202-agente@invariant.test'),
      ('${OF_OUT}', 'cs3202-fora@invariant.test')
      on conflict (id) do nothing;
    insert into public.organizations (id, slug, legal_name, display_name) values
      ('${ORG}', 'cs3202-org', 'CS 3202 Org', 'CS 3202'),
      ('${OTHER}', 'cs3202-outra', 'CS 3202 Outra', 'CS 3202 Outra')
      on conflict (id) do nothing;
    insert into public.user_organizations (user_id, organization_id, role, accepted_at) values
      ('${ADMIN}', '${ORG}', 'admin', now()),
      ('${AGENT}', '${ORG}', 'agent', now()),
      ('${OF_OUT}', '${OTHER}', 'admin', now())
      on conflict do nothing;
    insert into public.channel_sessions (id, organization_id, waha_session_name, webhook_secret_encrypted)
      values ('${SESSION}', '${ORG}', 'cs3202-sessao', '\\x00'::bytea)
      on conflict (id) do nothing;
  `);
});

describe("#3202 channel_sessions: the writing rule does not run when reading", () => {
  it("no rule that applies to SELECT calls fn_role_at_least", () => {
    const n = sql(`
      select count(*) from pg_policy
       where polrelid = 'public.channel_sessions'::regclass
         and polcmd in ('r', '*')
         and pg_get_expr(polqual, polrelid) ~ 'fn_role_at_least';
    `);
    expect(n).toBe("0");
  });

  it("writing continues to require admin: insert, update and delete have the rule", () => {
    const cmds = sql(`
      select string_agg(polcmd::text, '' order by polcmd::text) from pg_policy
       where polrelid = 'public.channel_sessions'::regclass
         and polname like 'channel_sessions_tenant_%'
         and coalesce(pg_get_expr(polqual, polrelid), pg_get_expr(polwithcheck, polrelid)) ~ 'fn_role_at_least\\(organization_id, ''admin''';
    `);
    expect(cmds).toBe("adw");
  });

  it("the organization's agent READS the connection, but does not change it", () => {
    expect(user(AGENT, `select count(*) from public.channel_sessions where id = '${SESSION}';`)).toBe("1");
    expect(
      user(AGENT, `with u as (update public.channel_sessions set display_name = 'x' where id = '${SESSION}' returning 1) select count(*) from u;`),
    ).toBe("0");
  });

  it("the organization admin changes the connection", () => {
    expect(
      user(ADMIN, `with u as (update public.channel_sessions set display_name = 'cs3202' where id = '${SESSION}' returning 1) select count(*) from u;`),
    ).toBe("1");
  });

  it("the admin from ANOTHER organization doesn't even see the connection", () => {
    expect(user(OF_OUT, `select count(*) from public.channel_sessions where id = '${SESSION}';`)).toBe("0");
  });
});
