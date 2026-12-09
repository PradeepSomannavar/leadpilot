import { execFileSync } from "node:child_process";

import { beforeAll, describe, expect, it } from "vitest";

import {
  DEFAULT_GOLDEN_CANDIDATE_RETENTION_DAYS,
  MIN_GOLDEN_CANDIDATE_RETENTION_DAYS,
} from "@/lib/retention/politica";

const container = process.env.TEST_DB_CONTAINER;
if (!container) {
  throw new Error("TEST_DB_CONTAINER not set — rode esta suíte via `pnpm test:db` (scripts/test-db.sh)");
}
const containerName: string = container;

function sql(script: string): string {
  return execFileSync(
    "docker",
    ["exec", "-i", containerName, "psql", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-tA", "-f", "-"],
    { input: script, encoding: "utf8" },
  ).trim();
}

const lastRow = (output: string) => output.split("\n").pop() ?? "";

function count(user: string, query: string): number {
  const output = sql(`
    set role authenticated;
    select set_config('request.jwt.claims', '{"sub":"${user}"}', false);
    ${query}
  `);
  const n = lastRow(output);
  if (!/^\d+$/.test(n)) throw new Error(`saída inesperada do psql: ${output}`);
  return Number(n);
}

const ORG = "04280428-0000-4000-8000-00000000000a";
const ORG_B = "04280428-0000-4000-8000-00000000000b";
const AGENT = "04280428-1111-4000-8000-00000000000a";
const AGENT_B = "04280428-1111-4000-8000-00000000000b";
const REASON = "probe_matched_without_hard_match";

const SKILL_OF_PODA = "poda-0428";


function tryInsert(values: string): string {
  return lastRow(
    sql(`
      do $$
      begin
        insert into public.golden_candidates
          (organization_id, job_id, fonte, skill, motivo, estagio_sugerido, estagio_confirmado)
          values ${values};
        raise exception 'aceitou a linha híbrida';
      exception when check_violation then null;
      end
      $$;
      select 'recusado';
    `),
  );
}

beforeAll(() => {
  sql(`
    insert into auth.users (id, email) values
      ('${AGENT}', 'golden-0428-a@invariant.test'),
      ('${AGENT_B}', 'golden-0428-b@invariant.test')
      on conflict do nothing;
    insert into public.organizations (id, slug, legal_name, display_name) values
      ('${ORG}', 'golden-0428-a', 'Golden 0428 A', 'Golden A'),
      ('${ORG_B}', 'golden-0428-b', 'Golden 0428 B', 'Golden B')
      on conflict (id) do nothing;
    insert into public.user_organizations (user_id, organization_id, role, accepted_at) values
      ('${AGENT}', '${ORG}', 'agent', now()),
      ('${AGENT_B}', '${ORG_B}', 'agent', now())
      on conflict do nothing;
    insert into public.golden_candidates (organization_id, job_id, fonte, skill, motivo)
    select v.org, gen_random_uuid(), 'skill_match_miss', 'agendar', '${REASON}'
      from (values ('${ORG}'::uuid), ('${ORG_B}'::uuid)) as v(org)
     where not exists (select 1 from public.golden_candidates g where g.organization_id = v.org);
  `);
});

describe("golden_candidates — isolation between organizations", () => {
  it.each([
    ["A", AGENT, ORG, ORG_B],
    ["B", AGENT_B, ORG_B, ORG],
  ])("the member of %s reads his own organization's and ZERO his neighbor's", (side, user, own, neighbor) => {
    expect(
      count(user, `select count(*) from public.golden_candidates where organization_id = '${own}';`),
    ).toBeGreaterThan(0);
    expect(
      count(user, `select count(*) from public.golden_candidates where organization_id = '${neighbor}';`),
    ).toBe(0);

    expect(count(user, "select count(*) from public.golden_candidates;")).toBe(
      count(user, `select count(*) from public.golden_candidates where organization_id = '${own}';`),
    );
  });

  it("the anon key doesn't read anything", () => {
    const output = sql(`
      set role anon;
      do $$
      begin
        perform 1 from public.golden_candidates limit 1;
        raise exception 'anon leu';
      exception when insufficient_privilege then null;
      end
      $$;
      select 'recusado';
    `);
    expect(lastRow(output)).toBe("recusado");
  });

  it("no one with a session WRITE: only the server writes the candidate", () => {
    sql(`
      set role authenticated;
      select set_config('request.jwt.claims', '{"sub":"${AGENT}"}', false);
      do $$
      begin
        insert into public.golden_candidates (organization_id, job_id, fonte, skill, motivo)
          values ('${ORG}', gen_random_uuid(), 'skill_match_miss', 'forjada pela sessão', '${REASON}');
      exception when others then null;
      end
      $$;
      do $$
      begin
        update public.golden_candidates set skill = 'reescrita' where organization_id = '${ORG}';
      exception when others then null;
      end
      $$;
      do $$
      begin
        delete from public.golden_candidates where organization_id = '${ORG}';
      exception when others then null;
      end
      $$;
    `);
    expect(
      lastRow(
        sql("select count(*) from public.golden_candidates where skill in ('forjada pela sessão', 'reescrita');"),
      ),
    ).toBe("0");
    expect(
      lastRow(sql(`select count(*) from public.golden_candidates where organization_id = '${ORG}' and skill = 'agendar';`)),
    ).not.toBe("0");
  });
});

describe("golden_candidates — the shape of the line", () => {
  it.each([
    ["near-miss com estágio", `('${ORG}', gen_random_uuid(), 'skill_match_miss', 's', '${REASON}', 'x', null)`],
    ["near-miss sem motivo", `('${ORG}', gen_random_uuid(), 'skill_match_miss', 's', null, null, null)`],
    ["divergência com skill", `('${ORG}', gen_random_uuid(), 'stage_classifier_divergence', 's', null, 'a', 'b')`],
    ["divergência sem o estágio confirmado", `('${ORG}', gen_random_uuid(), 'stage_classifier_divergence', null, null, 'a', null)`],
    ["fonte desconhecida", `('${ORG}', gen_random_uuid(), 'texto_do_cliente', 's', '${REASON}', null, null)`],
  ])("CHECK refuses hybrid line: %s", (caseValue, values) => {
    expect(tryInsert(values)).toBe("recusado");
  });

  it("the retry of the same shift does not duplicate: one line per (job, skill) and one per job in the divergence", () => {
    const job = "04280428-2222-4000-8000-000000000001";
    sql(`
      insert into public.golden_candidates (organization_id, job_id, fonte, skill, motivo)
        values ('${ORG}', '${job}', 'skill_match_miss', 'agendar', '${REASON}') on conflict do nothing;
      insert into public.golden_candidates (organization_id, job_id, fonte, skill, motivo)
        values ('${ORG}', '${job}', 'skill_match_miss', 'agendar', '${REASON}') on conflict do nothing;
      insert into public.golden_candidates (organization_id, job_id, fonte, skill, motivo)
        values ('${ORG}', '${job}', 'skill_match_miss', 'orcamento', '${REASON}') on conflict do nothing;
      insert into public.golden_candidates (organization_id, job_id, fonte, estagio_sugerido, estagio_confirmado)
        values ('${ORG}', '${job}', 'stage_classifier_divergence', 'a', 'b') on conflict do nothing;
      insert into public.golden_candidates (organization_id, job_id, fonte, estagio_sugerido, estagio_confirmado)
        values ('${ORG}', '${job}', 'stage_classifier_divergence', 'a', 'c') on conflict do nothing;
    `);
    expect(
      lastRow(
        sql(`select string_agg(fonte || ':' || coalesce(skill, '-'), ',' order by fonte, skill)
               from public.golden_candidates where job_id = '${job}';`),
      ),
    ).toBe("skill_match_miss:agendar,skill_match_miss:orcamento,stage_classifier_divergence:-");
  });
});

describe("fn_expurgar_candidatos_do_golden — the deadline, with the floor on the body", () => {
  function seed(): void {
    sql(`
      delete from public.golden_candidates where skill = '${SKILL_OF_PODA}';
      insert into public.golden_candidates (organization_id, job_id, fonte, skill, motivo, created_at) values
        ('${ORG}', gen_random_uuid(), 'skill_match_miss', '${SKILL_OF_PODA}', '${REASON}', now() - interval '10 days'),
        ('${ORG}', gen_random_uuid(), 'skill_match_miss', '${SKILL_OF_PODA}', '${REASON}', now() - interval '40 days'),
        ('${ORG_B}', gen_random_uuid(), 'skill_match_miss', '${SKILL_OF_PODA}', '${REASON}', now() - interval '120 days');
    `);
  }
  const restam = () =>
    Number(lastRow(sql(`select count(*) from public.golden_candidates where skill = '${SKILL_OF_PODA}';`)));

  it(`without a number, the standard applies (${DEFAULT_GOLDEN_CANDIDATE_RETENTION_DAYS} days): only 120 days are issued, from any organization`, () => {
    seed();
    sql("select public.fn_expurgar_candidatos_do_golden(null, 1000);");
    expect(restam()).toBe(2);
  });

  it(`below the floor (${MIN_GOLDEN_CANDIDATE_RETENTION_DAYS} days) is worth the floor: asking for 1 day does not erase 10`, () => {
    seed();
    sql("select public.fn_expurgar_candidatos_do_golden(1, 1000);");
    expect(restam()).toBe(1);
  });

  it("the lot limit is valid", () => {
    seed();
    expect(lastRow(sql("select public.fn_expurgar_candidatos_do_golden(1, 1);"))).toBe("1");
    expect(restam()).toBe(2);
  });

  it.each(["authenticated", "anon"])("%s does not perform pruning — only the service_role", (role) => {
    const output = sql(`
      set role ${role};
      do $$
      begin
        perform public.fn_expurgar_candidatos_do_golden(30, 1000);
        raise exception '${role} executou';
      exception when insufficient_privilege then null;
      end
      $$;
      select 'recusado';
    `);
    expect(lastRow(output)).toBe("recusado");
  });
});
