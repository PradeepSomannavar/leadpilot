import { readFileSync } from "node:fs";
import { join } from "node:path";

import { beforeAll, describe, expect, it } from "vitest";

import { countAs, lastLine, sql } from "./gov-helpers";

const MIGRATION = join(
  process.cwd(),
  "supabase",
  "migrations",
  "20261112200947_9362_reparar_leitura_de_llm_calls.sql",
);

const ORG = "eeeeeeee-0000-4000-8000-000000000001";
const ORG_B = "eeeeeeee-0000-4000-8000-000000000002";
const USER = "eeeeeeee-1111-4000-8000-000000000001";
const USER_B = "eeeeeeee-1111-4000-8000-000000000002";

const COST_CENTS = 350;


function user(userId: string, query: string): string {
  return lastLine(
    sql(`
      set role authenticated;
      select set_config('request.jwt.claims', '{"sub":"${userId}"}', false);
      ${query}
    `),
  );
}


function queryOfScreenOfExecutions(org: string): string {
  return `
    select id, purpose, provider, model, status, error_code, error_message, http_status,
           origem_da_escolha, input_tokens, output_tokens, cost_cents, latency_ms, created_at
      from public.llm_calls
     where organization_id = '${org}'
     order by created_at desc
     limit 100;
  `;
}


function queryOfCost(org: string): string {
  return `select public.fn_uso_de_ia('${org}', now() - interval '30 days', now() + interval '1 day', null, null)::text;`;
}

beforeAll(() => {
  sql(`
    insert into auth.users (id, email) values
      ('${USER}', 'exec-ia-a@invariant.test'),
      ('${USER_B}', 'exec-ia-b@invariant.test')
    on conflict (id) do nothing;

    insert into public.organizations (id, slug, legal_name, display_name) values
      ('${ORG}', 'exec-ia-a', 'Exec IA A', 'Exec IA A'),
      ('${ORG_B}', 'exec-ia-b', 'Exec IA B', 'Exec IA B')
    on conflict (id) do nothing;

    -- manager: é o papel mínimo que a tela de Execuções aceita
    -- (app/app/ai/runs/page.tsx) e o mesmo que a rota exige.
    insert into public.user_organizations (user_id, organization_id, role, accepted_at) values
      ('${USER}', '${ORG}', 'manager', now()),
      ('${USER_B}', '${ORG_B}', 'manager', now())
    on conflict do nothing;

    insert into public.llm_calls
      (id, organization_id, purpose, provider, model, input_tokens, output_tokens, cost_cents, latency_ms, status, created_at)
    values
      ('eeeeeeee-9999-4000-8000-000000000001', '${ORG}', 'agent_turn', 'openai', 'gpt-ficticio', 1200, 300, 200, 900, 'ok', now() - interval '2 hours'),
      ('eeeeeeee-9999-4000-8000-000000000002', '${ORG}', 'classifier', 'openai', 'gpt-ficticio', 400, 40, 150, 300, 'erro', now() - interval '1 hour'),
      ('eeeeeeee-9999-4000-8000-000000000003', '${ORG_B}', 'agent_turn', 'openai', 'gpt-ficticio', 999, 111, 780, 800, 'ok', now() - interval '3 hours')
    on conflict (id) do nothing;
  `);
  sql(`update public.llm_calls set error_code = 'credential_denied', error_message = 'recusado (fictício)'
        where id = 'eeeeeeee-9999-4000-8000-000000000002';`);
});

describe("AI › AI Executions and Cost read in user session (#4527)", () => {
  it("control: lines of both organizations exist in the bank", () => {


    expect(sql(`select count(*)::text from public.llm_calls where organization_id = '${ORG}'`)).toBe("2");
    expect(sql(`select count(*)::text from public.llm_calls where organization_id = '${ORG_B}'`)).toBe("1");
  });

  it("the installation that leaves the baseline/update has a PERMISSIVE reading policy in the three tables of 0050", () => {
    const rows = sql(`
      select p.tablename || ' ' || p.cmd || ' ' || p.permissive
        from pg_policies p
       where p.schemaname = 'public'
         and p.tablename in ('llm_calls', 'before_send_traces', 'flywheel_judge_verdicts')
         and p.permissive = 'PERMISSIVE'
         and p.cmd in ('ALL', 'SELECT')
       order by 1;
    `);
    for (const table of ["llm_calls", "before_send_traces", "flywheel_judge_verdicts"]) {
      expect(
        rows,
        `${table} está com RLS ligada e sem policy permissiva de leitura: a sessão do usuário lê 0 linha. ` +
          "A varredura da 0325 pula esta tabela (ela só age com RLS desligada) — o conserto é a migration 9362.",
      ).toContain(table);
    }
  });

  it("the member reads the organization's own executions — querying the screen, column by column", () => {
    const rows = sql(`
      set role authenticated;
      select set_config('request.jwt.claims', '{"sub":"${USER}"}', false);
      ${queryOfScreenOfExecutions(ORG)}
    `)
      .split("\n")
      .filter((l) => l.trim() !== "");

    expect(rows.filter((l) => l.includes("|")).length).toBe(2);

    expect(rows.some((l) => l.includes("classifier") && l.includes("credential_denied"))).toBe(true);
  });

  it("the cost of AI is not zero — screen RPC adds up to the organization's calls", () => {
    const use = JSON.parse(user(USER, queryOfCost(ORG))) as {
      totais: { chamadas: number; custo_cents: number };
    };
    expect(use.totais.chamadas).toBe(2);
    expect(use.totais.custo_cents).toBe(COST_CENTS);
  });

  it("reading is BY ORGANIZATION: the neighbor reads zero in both directions", () => {
    expect(countAs(USER_B, `select count(*) from public.llm_calls where organization_id = '${ORG}'`)).toBe(0);
    expect(countAs(USER, `select count(*) from public.llm_calls where organization_id = '${ORG_B}'`)).toBe(0);

    expect(countAs(USER_B, `select count(*) from public.llm_calls where organization_id = '${ORG_B}'`)).toBe(1);

    const useB = JSON.parse(user(USER_B, queryOfCost(ORG))) as {
      totais: { chamadas: number; custo_cents: number };
    };
    expect(useB.totais.chamadas).toBe(0);
    expect(useB.totais.custo_cents).toBe(0);
  });

  it("rebuilt the installation state (without permissive policy), the member reads 0 and the service role reads the SAME lines; 9362 returns the reading", () => {
    sql(`
      drop policy if exists tenant_isolation_llm_calls_all on public.llm_calls;
      drop policy if exists tenant_isolation_llm_calls_select on public.llm_calls;
      drop policy if exists tenant_isolation_before_send_traces_all on public.before_send_traces;
      drop policy if exists tenant_isolation_before_send_traces_select on public.before_send_traces;
      drop policy if exists tenant_isolation_flywheel_judge_verdicts_all on public.flywheel_judge_verdicts;
      drop policy if exists tenant_isolation_flywheel_judge_verdicts_select on public.flywheel_judge_verdicts;
    `);


    expect(countAs(USER, `select count(*) from public.llm_calls where organization_id = '${ORG}'`)).toBe(0);
    const withoutPolicy = JSON.parse(user(USER, queryOfCost(ORG))) as {
      totais: { chamadas: number; custo_cents: number };
    };
    expect(withoutPolicy.totais.chamadas).toBe(0);
    expect(withoutPolicy.totais.custo_cents).toBe(0);

    expect(sql(`select count(*)::text from public.llm_calls where organization_id = '${ORG}'`)).toBe("2");


    const migration = readFileSync(MIGRATION, "utf8");
    sql(migration);

    expect(countAs(USER, `select count(*) from public.llm_calls where organization_id = '${ORG}'`)).toBe(2);
    expect(countAs(USER_B, `select count(*) from public.llm_calls where organization_id = '${ORG}'`)).toBe(0);
    const withPolicy = JSON.parse(user(USER, queryOfCost(ORG))) as {
      totais: { chamadas: number; custo_cents: number };
    };
    expect(withPolicy.totais.chamadas).toBe(2);
    expect(withPolicy.totais.custo_cents).toBe(COST_CENTS);


    expect(() => sql(migration)).not.toThrow();
    expect(countAs(USER, `select count(*) from public.llm_calls where organization_id = '${ORG}'`)).toBe(2);
  });

  it("the contour applied by hand does not leave a duplicate policy after migration", () => {
    sql(`
      create policy contorno_da_comunidade on public.llm_calls
        for select to authenticated
        using (organization_id in (select public.fn_user_org_ids()));
    `);
    expect(countAs(USER, `select count(*) from public.llm_calls where organization_id = '${ORG}'`)).toBe(2);

    sql(readFileSync(MIGRATION, "utf8"));

    const permissivas = sql(`
      select coalesce(string_agg(policyname, ',' order by policyname), '')
        from pg_policies
       where schemaname = 'public' and tablename = 'llm_calls'
         and permissive = 'PERMISSIVE' and cmd = 'SELECT';
    `);
    expect(permissivas).toBe("tenant_isolation_llm_calls_select");

    expect(countAs(USER, `select count(*) from public.llm_calls where organization_id = '${ORG}'`)).toBe(2);
  });

  it("reapplying `baseline.sql` (the `update.sh` path) recreates the policy — the 0325 scan does not cure it alone", () => {
    sql(`
      drop policy if exists tenant_isolation_llm_calls_select on public.llm_calls;
      drop policy if exists tenant_isolation_before_send_traces_select on public.before_send_traces;
      drop policy if exists tenant_isolation_flywheel_judge_verdicts_select on public.flywheel_judge_verdicts;
      drop policy if exists tenant_isolation_llm_calls_all on public.llm_calls;
      drop policy if exists tenant_isolation_before_send_traces_all on public.before_send_traces;
      drop policy if exists tenant_isolation_flywheel_judge_verdicts_all on public.flywheel_judge_verdicts;
    `);
    expect(countAs(USER, `select count(*) from public.llm_calls where organization_id = '${ORG}'`)).toBe(0);

    sql(readFileSync(join(process.cwd(), "supabase", "baseline.sql"), "utf8"));

    expect(countAs(USER, `select count(*) from public.llm_calls where organization_id = '${ORG}'`)).toBe(2);
    expect(countAs(USER_B, `select count(*) from public.llm_calls where organization_id = '${ORG}'`)).toBe(0);
    const afterOfUpdate = JSON.parse(user(USER, queryOfCost(ORG))) as {
      totais: { chamadas: number; custo_cents: number };
    };
    expect(afterOfUpdate.totais.chamadas).toBe(2);
    expect(afterOfUpdate.totais.custo_cents).toBe(COST_CENTS);
  }, 300_000);
});
