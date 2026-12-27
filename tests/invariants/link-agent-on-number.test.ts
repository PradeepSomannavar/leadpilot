import { execFileSync } from "node:child_process";
import { beforeAll, describe, expect, it } from "vitest";

const container = process.env.TEST_DB_CONTAINER;
if (!container) {
  throw new Error(
    "TEST_DB_CONTAINER not set — rode esta suíte via `pnpm test:db` (scripts/test-db.sh)",
  );
}
const containerName: string = container;

function sql(script: string): string {
  return execFileSync(
    "docker",
    [
      "exec",
      "-i",
      containerName,
      "psql",
      "-U",
      "postgres",
      "-d",
      "postgres",
      "-v",
      "ON_ERROR_STOP=1",
      "-tA",
      "-f",
      "-",
    ],
    { input: script, encoding: "utf8" },
  ).trim();
}

function count(userId: string, countQuery: string): number {
  const out = sql(`
    set role authenticated;
    select set_config('request.jwt.claims', '{"sub":"${userId}"}', false);
    ${countQuery}
  `);
  const last = out.split("\n").pop();
  if (last === undefined || !/^\d+$/.test(last)) {
    throw new Error(`saída inesperada do psql: ${out}`);
  }
  return Number(last);
}

function write(userId: string, dml: string): boolean {
  try {
    const out = sql(`
      set role authenticated;
      select set_config('request.jwt.claims', '{"sub":"${userId}"}', false);
      with w as (${dml} returning 1) select count(*) from w;
    `);
    return Number(out.split("\n").pop()) > 0;
  } catch (err) {
    const stderr = (err as { stderr?: string }).stderr ?? "";
    if (stderr.includes("row-level security") || stderr.includes("permission denied")) return false;
    throw err;
  }
}

const ORG = "e0e0e0e0-0000-4000-8000-00000000000a";
const ORG_B = "e0e0e0e0-0000-4000-8000-00000000000b";
const USER = "e0e0e0e0-1111-4000-8000-00000000000a";
const USER_B = "e0e0e0e0-1111-4000-8000-00000000000b";
const SESS = "e0e0e0e0-2222-4000-8000-00000000000a";
const SESS_B = "e0e0e0e0-2222-4000-8000-00000000000b";
const AGENT = "e0e0e0e0-3333-4000-8000-00000000000a";
const AGENT_B = "e0e0e0e0-3333-4000-8000-00000000000b";
const VERSION = "e0e0e0e0-4444-4000-8000-00000000000a";
const VERSION_2 = "e0e0e0e0-4444-4000-8000-00000000001a";
const VERSION_3 = "e0e0e0e0-4444-4000-8000-00000000002a";
const VERSION_B = "e0e0e0e0-4444-4000-8000-00000000000b";

beforeAll(() => {
  sql(`
    insert into auth.users (id, email) values
      ('${USER}', 'vinculo-agent-a@invariant.test'),
      ('${USER_B}', 'vinculo-agent-b@invariant.test')
      on conflict (id) do nothing;

    insert into public.organizations (id, slug, legal_name, display_name) values
      ('${ORG}', 'vinculo-inv-a', 'Vinculo Invariant A', 'Vinculo A'),
      ('${ORG_B}', 'vinculo-inv-b', 'Vinculo Invariant B', 'Vinculo B')
      on conflict (id) do nothing;

    insert into public.user_organizations (user_id, organization_id, role, accepted_at) values
      ('${USER}', '${ORG}', 'admin', now()),
      ('${USER_B}', '${ORG_B}', 'agent', now())
      on conflict do nothing;

    insert into public.channel_sessions (id, organization_id, waha_session_name, webhook_secret_encrypted) values
      ('${SESS}', '${ORG}', 'vinculo-inv-a', '\\x00'::bytea),
      ('${SESS_B}', '${ORG_B}', 'vinculo-inv-b', '\\x00'::bytea)
      on conflict (id) do nothing;

    insert into public.ai_agents (id, organization_id, name, system_prompt, operation_mode)
      values ('${AGENT}', '${ORG}', 'Vinculo Invariant Agent', 'prompt de invariante', 'assisted')
      on conflict (id) do nothing;

    insert into public.ai_agent_versions
      (id, organization_id, agent_id, version_number, system_prompt, provider, model, channel_session_id, status)
      values
        ('${VERSION}',   '${ORG}', '${AGENT}', 1, 'prompt de invariante', 'anthropic', 'rls-test-model', '${SESS}', 'published'),
        ('${VERSION_2}', '${ORG}', '${AGENT}', 2, 'prompt de invariante 2', 'anthropic', 'rls-test-model', '${SESS}', 'draft'),
        ('${VERSION_3}', '${ORG}', '${AGENT}', 3, 'prompt de invariante 3', 'anthropic', 'rls-test-model', '${SESS}', 'draft')
      on conflict (id) do nothing;

    -- Versão da organização B: só para o caso do gate de PAPEL (usuário de
    -- baixo papel tentando escrever na PRÓPRIA organização) e para o controle
    -- positivo do admin logo abaixo. O agente de B não participa das cercas de
    -- isolamento do arquivo; ali o vizinho é sempre o A.
    insert into public.ai_agents (id, organization_id, name, system_prompt, operation_mode)
      values ('${AGENT_B}', '${ORG_B}', 'Vinculo Invariant Agent B', 'prompt de invariante', 'assisted')
      on conflict (id) do nothing;

    insert into public.ai_agent_versions
      (id, organization_id, agent_id, version_number, system_prompt, provider, model, channel_session_id, status)
      values ('${VERSION_B}', '${ORG_B}', '${AGENT_B}', 1, 'prompt de invariante', 'anthropic', 'rls-test-model', '${SESS_B}', 'published')
      on conflict (id) do nothing;

    insert into public.ai_agent_version_channels
      (organization_id, agent_version_id, channel_session_id)
      values ('${ORG}', '${VERSION}', '${SESS}')
      on conflict (agent_version_id, channel_session_id) do nothing;
  `);
});

describe("ai_agent_version_channels — slice 1 fences", () => {
  it("RLS on, read by organization and write under fn_role_at_least", () => {
    expect(
      sql(
        `select relrowsecurity::text from pg_class
          where relname = 'ai_agent_version_channels' and relnamespace = 'public'::regnamespace;`,
      ),
    ).toBe("true");
    expect(
      Number(
        sql(
          `select count(*) from pg_policies
            where schemaname = 'public' and tablename = 'ai_agent_version_channels'
              and policyname = 'tenant_isolation_ai_agent_version_channels_all';`,
        ),
      ),
    ).toBe(0);
    expect(
      Number(
        sql(
          `select count(*) from pg_policies
            where schemaname = 'public' and tablename = 'ai_agent_version_channels'
              and policyname = 'tenant_isolation_ai_agent_version_channels_select'
              and cmd = 'SELECT';`,
        ),
      ),
    ).toBe(1);
    expect(
      Number(
        sql(
          `select count(*) from pg_policies
            where schemaname = 'public' and tablename = 'ai_agent_version_channels'
              and policyname = 'tenant_isolation_ai_agent_version_channels_write'
              and cmd = 'ALL'
              and (coalesce(qual, '') || coalesce(with_check, '')) like '%role_at_least%';`,
        ),
      ),
    ).toBe(1);
  });

  it("policy DOES NOT quote `conversations` (avoids infinite RLS recursion)", () => {
    const citation = sql(
      `select coalesce(string_agg(d, ' '), '')
         from (
           select coalesce(qual, '') || ' ' || coalesce(with_check, '') as d
             from pg_policies
            where schemaname = 'public' and tablename = 'ai_agent_version_channels'
         ) t
        where d ilike '%conversations%';`,
    );
    expect(citation).toBe("");
  });

  it("anon does not have any privileges on the table", () => {
    expect(
      Number(
        sql(
          `select count(*) from information_schema.role_table_grants
            where table_schema = 'public' and table_name = 'ai_agent_version_channels'
              and grantee = 'anon';`,
        ),
      ),
    ).toBe(0);
  });

  it("A's agent reads its own link (positive control) and ZERO from neighbor B", () => {
    expect(
      count(USER, `select count(*) from public.ai_agent_version_channels where organization_id = '${ORG}';`),
    ).toBeGreaterThanOrEqual(1);
    expect(
      count(USER, `select count(*) from public.ai_agent_version_channels where organization_id = '${ORG_B}';`),
    ).toBe(0);
  });

  it("the SAME version does not declare the same number twice (unique per version+number)", () => {
    const result = sql(`
      do $$
      begin
        insert into public.ai_agent_version_channels
          (organization_id, agent_version_id, channel_session_id)
          values ('${ORG}', '${VERSION}', '${SESS}');
        raise exception 'NAO_DEVERIA';
      exception
        when unique_violation then raise notice 'BLOQUEADO';
      end $$;
      select 1;
    `);
    expect(result).toContain("1");
  });

  it("DIFFERENT versions can declare the same number (not unique per number)", () => {
    const inseridas = sql(`
      insert into public.ai_agent_version_channels
        (organization_id, agent_version_id, channel_session_id)
        values ('${ORG}', '${VERSION_2}', '${SESS}')
        on conflict (agent_version_id, channel_session_id) do nothing
      returning 1;
    `);
    expect(inseridas.split("\n").filter((l) => l.trim() !== "").length).toBeGreaterThanOrEqual(1);
  });

  it("deleting the VERSION deletes the link (cascade)", () => {
    const before = Number(
      sql(`select count(*) from public.ai_agent_version_channels where agent_version_id = '${VERSION_2}';`),
    );
    expect(before).toBe(1);
    sql(`delete from public.ai_agent_versions where id = '${VERSION_2}';`);
    const after = Number(
      sql(`select count(*) from public.ai_agent_version_channels where agent_version_id = '${VERSION_2}';`),
    );
    expect(after).toBe(0);
  });

  it("deleting the linked NUMBER is BARRED (on delete restrict)", () => {
    const result = sql(`
      do $$
      begin
        delete from public.channel_sessions where id = '${SESS}';
        raise exception 'NAO_DEVERIA';
      exception
        when foreign_key_violation then raise notice 'BLOQUEADO';
      end $$;
      select 1;
    `);
    expect(result).toContain("1");
  });

  it("POSITIVE CONTROL: the organization's admin writes the bond itself", () => {
    const passou = write(
      USER,
      `insert into public.ai_agent_version_channels
         (organization_id, agent_version_id, channel_session_id)
         values ('${ORG}', '${VERSION_3}', '${SESS}')`,
    );
    expect(passou).toBe(true);
  });

  it("the lower role (agent) is BARRED from writing in THEIR OWN organization", () => {
    const passou = write(
      USER_B,
      `insert into public.ai_agent_version_channels
         (organization_id, agent_version_id, channel_session_id)
         values ('${ORG_B}', '${VERSION_B}', '${SESS_B}')`,
    );
    expect(passou).toBe(false);
  });

  it("writing authenticated to ANOTHER organization is barred by the policy", () => {
    const passou = write(
      USER,
      `insert into public.ai_agent_version_channels
         (organization_id, agent_version_id, channel_session_id)
         values ('${ORG_B}', '${VERSION_B}', '${SESS_B}')`,
    );
    expect(passou).toBe(false);
  });

  it.each([
    ["o número", VERSION, SESS_B],
    ["a versão", VERSION_B, SESS],
  ])("A's line does not point to %s of ANOTHER organization (composite FK)", (_o, version, number) => {
    expect(() =>
      sql(`
        set role authenticated;
        select set_config('request.jwt.claims', '{"sub":"${USER}"}', false);
        insert into public.ai_agent_version_channels
          (organization_id, agent_version_id, channel_session_id)
          values ('${ORG}', '${version}', '${number}');
      `),
    ).toThrow(/violates foreign key constraint "ai_agent_version_channels_(versao|numero)_da_org_fk"/);
  });
});
