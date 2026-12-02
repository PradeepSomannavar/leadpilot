import { execFileSync } from "node:child_process";

import { beforeAll, describe, expect, it } from "vitest";

import { ESTADOS_QUE_PERGUNTAM } from "@/lib/ai/decisao/config";
import {
  RETENCAO_OBSERVACOES_DO_JEV_DIAS_PADRAO,
  RETENCAO_OBSERVACOES_DO_JEV_DIAS_PISO,
} from "@/lib/retencao/politica";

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

const ORG = "04160416-0000-4000-8000-00000000000a";
const ORG_B = "04160416-0000-4000-8000-00000000000b";
const AGENT = "04160416-1111-4000-8000-00000000000a";
const AGENT_B = "04160416-1111-4000-8000-00000000000b";

const TEMPLATE_OF_PODA = "poda-0416";

beforeAll(() => {
  sql(`
    insert into auth.users (id, email) values
      ('${AGENT}', 'jev-0416-a@invariant.test'),
      ('${AGENT_B}', 'jev-0416-b@invariant.test')
      on conflict do nothing;
    insert into public.organizations (id, slug, legal_name, display_name) values
      ('${ORG}', 'jev-0416-a', 'Jev 0416 A', 'Jev A'),
      ('${ORG_B}', 'jev-0416-b', 'Jev 0416 B', 'Jev B')
      on conflict (id) do nothing;
    insert into public.user_organizations (user_id, organization_id, role, accepted_at) values
      ('${AGENT}', '${ORG}', 'agent', now()),
      ('${AGENT_B}', '${ORG_B}', 'agent', now())
      on conflict do nothing;
    insert into public.jev_observacoes (organization_id, tarefa, estado, rotulo_jev, rotulo_atual)
    select v.org, 'manipulacao', 'observando', 'high', 'low'
      from (values ('${ORG}'::uuid), ('${ORG_B}'::uuid)) as v(org)
     where not exists (select 1 from public.jev_observacoes o where o.organization_id = v.org);
  `);
});

describe("jev_observacoes — isolation between organizations", () => {
  it.each([
    ["A", AGENT, ORG, ORG_B],
    ["B", AGENT_B, ORG_B, ORG],
  ])("the member of %s reads his own organization's and ZERO his neighbor's", (side, user, own, neighbor) => {
    expect(
      count(user, `select count(*) from public.jev_observacoes where organization_id = '${own}';`),
    ).toBeGreaterThan(0);
    expect(
      count(user, `select count(*) from public.jev_observacoes where organization_id = '${neighbor}';`),
    ).toBe(0);

    expect(count(user, "select count(*) from public.jev_observacoes;")).toBe(
      count(user, `select count(*) from public.jev_observacoes where organization_id = '${own}';`),
    );
  });

  it("the anon key doesn't read anything", () => {
    const output = sql(`
      set role anon;
      do $$
      begin
        perform 1 from public.jev_observacoes limit 1;
        raise exception 'anon leu';
      exception when insufficient_privilege then null;
      end
      $$;
      select 'recusado';
    `);
    expect(lastRow(output)).toBe("recusado");
  });

  it("no one with a session WRITE: only the server records the observation", () => {


    sql(`
      set role authenticated;
      select set_config('request.jwt.claims', '{"sub":"${AGENT}"}', false);
      do $$
      begin
        insert into public.jev_observacoes (organization_id, tarefa, estado, modelo)
          values ('${ORG}', 'manipulacao', 'decidindo', 'forjada pela sessão');
      exception when others then null;
      end
      $$;
      do $$
      begin
        update public.jev_observacoes set rotulo_atual = 'high' where organization_id = '${ORG}';
      exception when others then null;
      end
      $$;
      do $$
      begin
        delete from public.jev_observacoes where organization_id = '${ORG}';
      exception when others then null;
      end
      $$;
    `);
    expect(lastRow(sql("select count(*) from public.jev_observacoes where modelo = 'forjada pela sessão';"))).toBe("0");
    expect(
      lastRow(sql(`select count(*) from public.jev_observacoes where organization_id = '${ORG}' and rotulo_atual = 'low';`)),
    ).not.toBe("0");
  });
});

describe("jev_observacoes — what the column accepts", () => {
  it("the CHECK of `estado` accepts exactly STATES_QUE_QUESTION (lib/ai/decisao/config.ts)", () => {
    const def = sql(
      "select pg_get_constraintdef(oid) from pg_constraint where conname = 'jev_observacoes_estado_check';",
    );
    const inDatabase = [...def.matchAll(/'([^']+)'::text/g)].map((m) => m[1]).sort();
    expect(inDatabase.length, "o CHECK sumiu ou mudou de forma — ENSINE ESTE TESTE").toBeGreaterThan(0);
    expect(inDatabase).toEqual([...ESTADOS_QUE_PERGUNTAM].sort());
  });

  it("`concordou` is generated, and null without a pair — without a pair is not a disagreement", () => {
    const row = sql(`
      with o as (
        insert into public.jev_observacoes (organization_id, tarefa, estado, rotulo_jev, rotulo_atual) values
          ('${ORG_B}', 'x', 'observando', 'high', 'high'),
          ('${ORG_B}', 'x', 'observando', 'high', 'low'),
          ('${ORG_B}', 'x', 'observando', 'high', null)
        returning rotulo_atual, concordou
      )
      select string_agg(coalesce(rotulo_atual, '∅') || '=' || coalesce(concordou::text, 'null'), ',' order by rotulo_atual nulls last) from o;
    `);
    expect(lastRow(row)).toBe("high=true,low=false,∅=null");
  });
});

describe("fn_expurgar_observacoes_do_jev — the deadline, with the floor on the body", () => {
  function seed(): void {
    sql(`
      delete from public.jev_observacoes where modelo = '${TEMPLATE_OF_PODA}';
      insert into public.jev_observacoes (organization_id, tarefa, estado, modelo, created_at) values
        ('${ORG}', 'manipulacao', 'observando', '${TEMPLATE_OF_PODA}', now() - interval '10 days'),
        ('${ORG}', 'manipulacao', 'observando', '${TEMPLATE_OF_PODA}', now() - interval '40 days'),
        ('${ORG_B}', 'manipulacao', 'observando', '${TEMPLATE_OF_PODA}', now() - interval '120 days');
    `);
  }
  const restam = () =>
    Number(lastRow(sql(`select count(*) from public.jev_observacoes where modelo = '${TEMPLATE_OF_PODA}';`)));

  it(`without a number, the standard applies (${RETENCAO_OBSERVACOES_DO_JEV_DIAS_PADRAO} days): only the 120-day period comes out, from any organization`, () => {
    seed();
    sql("select public.fn_expurgar_observacoes_do_jev(null, 1000);");
    expect(restam()).toBe(2);
  });

  it(`below the floor (${RETENCAO_OBSERVACOES_DO_JEV_DIAS_PISO} days) worth the floor: asking for 1 day does not erase 10`, () => {
    seed();
    sql("select public.fn_expurgar_observacoes_do_jev(1, 1000);");
    expect(restam()).toBe(1);
  });

  it("the lot limit is valid", () => {
    seed();
    expect(lastRow(sql("select public.fn_expurgar_observacoes_do_jev(1, 1);"))).toBe("1");
    expect(restam()).toBe(2);
  });

  it("whoever has a session does not perform pruning — only the service_role", () => {
    const output = sql(`
      set role authenticated;
      do $$
      begin
        perform public.fn_expurgar_observacoes_do_jev(30, 1000);
        raise exception 'authenticated executou';
      exception when insufficient_privilege then null;
      end
      $$;
      select 'recusado';
    `);
    expect(lastRow(output)).toBe("recusado");
  });
});
