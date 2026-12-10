import { beforeEach, describe, expect, it } from "vitest";

import { lastLine, sql } from "./gov-helpers";

const ORG = "26100000-0000-4000-8000-000000000001";
const CONTACT = "26100000-0000-4000-8000-000000000002";


function id(n: number): string {
  return `26100000-1111-4000-8000-${String(n).padStart(12, "0")}`;
}

function account(query: string): number {
  return Number(lastLine(sql(query)));
}

function enfileirar(opts: { id: string; status: string; idadeDias: number }): void {
  sql(`
    insert into job_queue (id, organization_id, contact_id, kind, payload, status, created_at)
    values ('${opts.id}', '${ORG}', '${CONTACT}', 'inbound_turn', '{}'::jsonb,
            '${opts.status}', now() - interval '${opts.idadeDias} days');
  `);
}

beforeEach(() => {
  sql(`
    insert into organizations (id, slug, legal_name, display_name)
      values ('${ORG}', 'org-retencao-261', 'Org Retencao LTDA', 'Org Retencao')
      on conflict (id) do nothing;
    insert into contacts (id, organization_id, name, phone_number)
      values ('${CONTACT}', '${ORG}', 'Lead da Poda', '+5511900000261')
      on conflict (id) do nothing;
    delete from agent_inbox_items where organization_id = '${ORG}';
    delete from job_queue where organization_id = '${ORG}';
    delete from api_audit_log where organization_id = '${ORG}';
  `);
});

describe("fn_podar_fila_de_jobs — deletes the old terminal, preserves the one that has the owner", () => {
  it("positive control: the function exists and returns integer", () => {


    expect(account(`select public.fn_podar_fila_de_jobs(90, 100)`)).toBeGreaterThanOrEqual(0);
  });

  it("delete old done/failed/dead and DO NOT touch pending/running", () => {
    enfileirar({ id: id(1), status: "done", idadeDias: 200 });
    enfileirar({ id: id(2), status: "failed", idadeDias: 200 });
    enfileirar({ id: id(3), status: "dead", idadeDias: 200 });


    enfileirar({ id: id(4), status: "pending", idadeDias: 200 });
    enfileirar({ id: id(5), status: "running", idadeDias: 200 });

    const deleted = account(`select public.fn_podar_fila_de_jobs(90, 1000)`);
    expect(deleted).toBe(3);

    const remained = sql(
      `select string_agg(status, ',' order by status) from job_queue where organization_id = '${ORG}'`,
    );
    expect(lastLine(remained)).toBe("pending,running");
  });

  it("DOES NOT delete recent terminal (the cut is by age, and is by created_at)", () => {
    enfileirar({ id: id(6), status: "done", idadeDias: 10 });
    expect(account(`select public.fn_podar_fila_de_jobs(90, 1000)`)).toBe(0);
    expect(account(`select count(*) from job_queue where id = '${id(6)}'`)).toBe(1);
  });

  it("DO NOT delete `dead` whose notice in the Center is still OPEN", () => {
    enfileirar({ id: id(7), status: "dead", idadeDias: 400 });
    enfileirar({ id: id(8), status: "dead", idadeDias: 400 });
    sql(`
      insert into agent_inbox_items (organization_id, kind, severity, title, ref_kind, ref_id, status)
      values ('${ORG}', 'job_dead', 'critical', 'Job descartado', 'job_queue', '${id(7)}', 'open'),
             ('${ORG}', 'job_dead', 'critical', 'Job descartado', 'job_queue', '${id(8)}', 'resolved');
    `);

    expect(account(`select public.fn_podar_fila_de_jobs(90, 1000)`)).toBe(1);

    expect(account(`select count(*) from job_queue where id = '${id(7)}'`)).toBe(1);
    expect(account(`select count(*) from job_queue where id = '${id(8)}'`)).toBe(0);
  });

  it("the protected job does not lock the queue: the batch jumps over it", () => {
    enfileirar({ id: id(9), status: "dead", idadeDias: 500 });
    sql(`
      insert into agent_inbox_items (organization_id, kind, severity, title, ref_kind, ref_id, status)
      values ('${ORG}', 'job_dead', 'critical', 'Job descartado', 'job_queue', '${id(9)}', 'open');
    `);
    enfileirar({ id: id(10), status: "done", idadeDias: 400 });



    expect(account(`select public.fn_podar_fila_de_jobs(90, 1)`)).toBe(1);
    expect(account(`select count(*) from job_queue where id = '${id(10)}'`)).toBe(0);
  });

  it("respects `p_limite` (this is what makes DELETE batch, not crash)", () => {
    for (let i = 0; i < 5; i += 1) {
      enfileirar({ id: id(20 + i), status: "done", idadeDias: 300 });
    }
    expect(account(`select public.fn_podar_fila_de_jobs(90, 2)`)).toBe(2);
    expect(account(`select count(*) from job_queue where organization_id = '${ORG}'`)).toBe(3);
  });

  it("the 7-day PISO lives in the function: p_retencao_dias = 0 does not delete yesterday's", () => {
    enfileirar({ id: id(30), status: "done", idadeDias: 1 });
    enfileirar({ id: id(31), status: "done", idadeDias: 30 });

    expect(account(`select public.fn_podar_fila_de_jobs(0, 1000)`)).toBe(1);
    expect(account(`select count(*) from job_queue where id = '${id(30)}'`)).toBe(1);
  });

  it("cascade takes send_ledger from run (DECLARED effect, no surprise)", () => {
    enfileirar({ id: id(40), status: "done", idadeDias: 300 });
    sql(`
      insert into send_ledger (organization_id, contact_id, job_id, seq, body_hash, status)
      values ('${ORG}', '${CONTACT}', '${id(40)}', 1, 'hash-261', 'accepted');
    `);
    expect(account(`select count(*) from send_ledger where job_id = '${id(40)}'`)).toBe(1);

    account(`select public.fn_podar_fila_de_jobs(90, 1000)`);

    expect(account(`select count(*) from send_ledger where job_id = '${id(40)}'`)).toBe(0);
  });
});

describe("fn_expurgar_auditoria_vencida — the retention that the doctrine promised", () => {
  function auditar(opts: { id: string; idadeDias: number }): void {
    sql(`
      insert into api_audit_log (id, organization_id, action, created_at)
      values ('${opts.id}', '${ORG}', 'retention.sweep_run',
              now() - interval '${opts.idadeDias} days');
    `);
  }

  it("erases what has passed retention and preserves what has not", () => {
    auditar({ id: id(50), idadeDias: 2000 });
    auditar({ id: id(51), idadeDias: 1000 });
    expect(account(`select public.fn_expurgar_auditoria_vencida(1825, 1000)`)).toBe(1);
    expect(account(`select count(*) from api_audit_log where id = '${id(51)}'`)).toBe(1);
  });

  it("the 90-day PISO lives in the function: not even with p_retencao_dias = 0 does a recent trace be erased", () => {
    auditar({ id: id(52), idadeDias: 10 });
    auditar({ id: id(53), idadeDias: 400 });
    expect(account(`select public.fn_expurgar_auditoria_vencida(0, 1000)`)).toBe(1);
    expect(account(`select count(*) from api_audit_log where id = '${id(52)}'`)).toBe(1);
  });

  it("respects `p_limite`", () => {
    for (let i = 0; i < 4; i += 1) auditar({ id: id(60 + i), idadeDias: 2000 });
    expect(account(`select public.fn_expurgar_auditoria_vencida(1825, 2)`)).toBe(2);
    expect(account(`select count(*) from api_audit_log where organization_id = '${ORG}'`)).toBe(2);
  });
});

describe("append-only: where the purge can go through, and where it cannot", () => {
  it("NOBODY has DELETE/UPDATE/TRUNCATE GRANT in api_audit_log — not even service_role", () => {
    const rows = sql(`
      select coalesce(string_agg(grantee || ':' || privilege_type, ',' order by grantee), '')
        from information_schema.role_table_grants
       where table_schema = 'public' and table_name = 'api_audit_log'
         and privilege_type in ('DELETE', 'UPDATE', 'TRUNCATE')
         and grantee in ('anon', 'authenticated', 'service_role');
    `);
    expect(lastLine(rows)).toBe("");
  });

  it("INSERT and SELECT still stand (positive revoke control)", () => {
    const privileges = lastLine(
      sql(`
      select coalesce(string_agg(distinct privilege_type, ',' order by privilege_type), '')
        from information_schema.role_table_grants
       where table_schema = 'public' and table_name = 'api_audit_log'
         and grantee = 'service_role';
    `),
    );
    expect(privileges).toContain("INSERT");
    expect(privileges).toContain("SELECT");
  });

  it("the two functions are not executable by anon nor by authenticated", () => {
    for (const fn of ["fn_podar_fila_de_jobs", "fn_expurgar_auditoria_vencida"]) {
      for (const role of ["anon", "authenticated"]) {
        const can = lastLine(
          sql(`select has_function_privilege('${role}', 'public.${fn}(int,int)', 'EXECUTE')`),
        );
        expect(can, `${role} pode executar ${fn}`).toBe("f");
      }
    }
  });

  it("service_role CAN do both (positive revoke control)", () => {


    for (const fn of ["fn_podar_fila_de_jobs", "fn_expurgar_auditoria_vencida"]) {
      const can = lastLine(
        sql(`select has_function_privilege('service_role', 'public.${fn}(int,int)', 'EXECUTE')`),
      );
      expect(can, `service_role NÃO pode executar ${fn}`).toBe("t");
    }
  });
});
