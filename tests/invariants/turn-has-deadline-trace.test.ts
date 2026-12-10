import { randomUUID } from "node:crypto";

import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { lastLine, sql } from "./gov-helpers";

const ORG = "07780778-0000-4000-8000-000000000001";
const ORG_2 = "07780778-0000-4000-8000-000000000002";
const CONVERSATION = "07780778-0000-4000-8000-000000000003";

const account = (q: string): number => Number(lastLine(sql(q)));

function traco(opts: { idadeDias: number; org?: string; previa?: boolean }): string {
  const org = opts.org ?? ORG;
  const columns = opts.previa === true ? "preview_run_id, is_dry_run" : "job_id, is_dry_run";
  const values = opts.previa === true ? `'run-${randomUUID()}', true` : `'${randomUUID()}', false`;
  return lastLine(


    sql(`
      with novo as (
        insert into agent_turn_traces
          (organization_id, ${columns}, conversation_id, status, provider, model,
           tokens_in, tokens_out, latency_ms, created_at, updated_at)
        values ('${org}', ${values}, '${CONVERSATION}', 'completed', 'anthropic', 'claude',
                10, 5, 900, now() - interval '${opts.idadeDias} days',
                now() - interval '${opts.idadeDias} days')
        returning id
      )
      select id from novo;
    `),
  );
}

const there = (id: string): boolean =>
  account(`select count(*) from agent_turn_traces where id = '${id}'`) === 1;

beforeAll(() => {
  sql(`
    insert into organizations (id, slug, legal_name, display_name) values
      ('${ORG}', 'org-traco-0778', 'Org Traco 0778 LTDA', 'Org 0778'),
      ('${ORG_2}', 'org-traco-0778-b', 'Org Traco 0778 B LTDA', 'Org 0778 B')
      on conflict (id) do nothing;
  `);
});

beforeEach(() => {
  sql(`delete from agent_turn_traces where organization_id in ('${ORG}', '${ORG_2}')`);
});

describe("fn_expurgar_traco_do_turno_vincido — deletes the expired one, keeps the rest", () => {
  it("deletes the trace older than the window and saves the recent one, in both forms of the key", () => {
    const old = traco({ idadeDias: 150 });
    const recent = traco({ idadeDias: 20 });
    const previewOld = traco({ idadeDias: 150, previa: true });


    expect(account("select public.fn_expurgar_traco_do_turno_vencido(0, 10000)")).toBe(2);
    expect([there(old), there(recent), there(previewOld)]).toEqual([false, true, false]);
  });

  it("the 100 day floor is not punctured by any knob", () => {
    const ofNoventa = traco({ idadeDias: 90 });
    const ofCentoEVinte = traco({ idadeDias: 120 });



    expect(account("select public.fn_expurgar_traco_do_turno_vencido(1, 10000)")).toBe(1);
    expect([there(ofNoventa), there(ofCentoEVinte)]).toEqual([true, false]);
  });

  it("without any arguments, the window is that of AI telemetry: 400 days", () => {
    const ofTrezentosENoventa = traco({ idadeDias: 390 });
    const ofQuatrocentosETen = traco({ idadeDias: 410 });


    expect(account("select public.fn_expurgar_traco_do_turno_vencido()")).toBe(1);
    expect([there(ofTrezentosENoventa), there(ofQuatrocentosETen)]).toEqual([true, false]);
  });

  it("the lot is respected: p_limite 2 erases 2, and the remainder is left for the next round", () => {


    const velhos = [0, 1, 2].map((i) => traco({ idadeDias: 500 + i }));



    expect(account("select public.fn_expurgar_traco_do_turno_vencido(400, 2)")).toBe(2);
    expect(velhos.map(there)).toEqual([true, false, false]);


    expect(account("select public.fn_expurgar_traco_do_turno_vencido(400, 2)")).toBe(1);
    expect(velhos.map(there)).toEqual([false, false, false]);
  });

  it("pruning does not have a line selector: deletes from ALL organizations", () => {


    const ofOrg = traco({ idadeDias: 500 });
    const ofOrgB = traco({ idadeDias: 500, org: ORG_2 });

    expect(account("select public.fn_expurgar_traco_do_turno_vencido(400, 10000)")).toBe(2);
    expect([there(ofOrg), there(ofOrgB)]).toEqual([false, false]);
  });
});

describe("the reader achieves exactly what pruning holds", () => {
  it("nothing the reader shows (recent window) is deleted", () => {
    const now = traco({ idadeDias: 0 });
    const ofFiveDays = traco({ idadeDias: 5 });
    const ofTrintaDays = traco({ idadeDias: 30 });


    expect(account("select public.fn_expurgar_traco_do_turno_vencido()")).toBe(0);


    const readByReader = account(`
      select count(*) from agent_turn_traces
       where organization_id = '${ORG}'
         and created_at >= now() - interval '7 days'
    `);
    expect(readByReader).toBe(2);
    expect([there(now), there(ofFiveDays), there(ofTrintaDays)]).toEqual([true, true, true]);
  });

  it("After the purge, the reader continues reading what was left (the shift line does not disappear)", () => {
    const old = traco({ idadeDias: 200 });
    const newValue = traco({ idadeDias: 1 });
    expect(account("select public.fn_expurgar_traco_do_turno_vencido(100, 10000)")).toBe(1);
    expect(there(old)).toBe(false);


    const row = lastLine(
      sql(`
        select status || '|' || provider || '|' || model || '|' || tokens_in
          from agent_turn_traces
         where organization_id = '${ORG}' and id = '${newValue}'
      `),
    );
    expect(row).toBe("completed|anthropic|claude|10");
  });
});

describe("the function is not executable by anon nor authenticated", () => {
  it.each(["anon", "authenticated"])("%s does not execute", (role) => {
    expect(
      sql(
        `select has_function_privilege('${role}', 'public.fn_expurgar_traco_do_turno_vencido(int,int)', 'EXECUTE')`,
      ),
    ).toBe("f");
  });

  it("positive control: service_role executes", () => {

    expect(
      sql(
        "select has_function_privilege('service_role', 'public.fn_expurgar_traco_do_turno_vencido(int,int)', 'EXECUTE')",
      ),
    ).toBe("t");
  });
});
