import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { motivoDoErro, sql } from "./psql-transporte";

const ROOT = process.cwd();
const BASELINE = readFileSync(join(ROOT, "supabase", "baseline.sql"), "utf8");
const GUIDE = readFileSync(join(ROOT, "docs", "deploy-selfhost", "README.md"), "utf8");

const LABEL_0525 =
  "-- ---- o audit log é só-inclusão para TODO papel que não seja o dono (migration 0525) ----";


function blockOf0525(): string {
  const start = BASELINE.indexOf(LABEL_0525);
  if (start === -1) throw new Error("rótulo da 0525 não encontrado no baseline");
  if (BASELINE.indexOf(LABEL_0525, start + 1) !== -1)
    throw new Error("rótulo da 0525 repetido no baseline");
  const end = BASELINE.indexOf("\n-- ---- ", start + LABEL_0525.length);
  return BASELINE.slice(start, end === -1 ? undefined : end);
}


function receitaOfGuide(): string {
  const blocks = [...GUIDE.matchAll(/```sql\n([\s\S]*?)```/g)]
    .map((m) => m[1] ?? "")
    .filter((b) => b.includes("create role agent_worker"));
  const [block] = blocks;
  if (blocks.length !== 1 || block === undefined) {
    throw new Error(`esperava 1 bloco sql com 'create role agent_worker', achei ${blocks.length}`);
  }
  return block;
}

const BRAND = "SONDA|";

function sondasDesfeitas(body: string): string[] {
  return sql(`begin;\n${body}\nrollback;`)
    .split("\n")
    .filter((row) => row.startsWith(BRAND))
    .map((row) => row.slice(BRAND.length));
}


function probePrivs(role: string, table: string, privs: readonly string[]): string {
  return `
    select '${BRAND}' || coalesce(string_agg(p, ',' order by p), '')
      from unnest(array[${privs.map((p) => `'${p}'`).join(", ")}]) p
     where has_table_privilege('${role}', '${table}', p);`;
}


const PROBE_GRANTS_DIRETOS = `
  select '${BRAND}' || coalesce(string_agg(distinct case when a.grantee = 0 then 'PUBLIC' else r.rolname end, ',' ), '')
    from pg_class c
    cross join lateral aclexplode(c.relacl) a
    left join pg_roles r on r.oid = a.grantee
   where c.oid = 'public.api_audit_log'::regclass
     and a.grantee <> c.relowner
     and a.privilege_type in ('UPDATE', 'DELETE', 'TRUNCATE');`;

const ADULTERA = ["DELETE", "TRUNCATE", "UPDATE"] as const;
const WRITES = ["INSERT", "SELECT"] as const;

describe("api_audit_log is inclusion-only for all roles (migration 0525)", () => {
  it("control: the old form of the recipe gives UPDATE, DELETE and TRUNCATE to a role outside the 0258 list", () => {
    const [before] = sondasDesfeitas(`
      create role inv_0525_worker nologin;
      grant select, insert, update, delete on all tables in schema public to inv_0525_worker;
      grant truncate on table public.api_audit_log to inv_0525_worker;
      ${probePrivs("inv_0525_worker", "public.api_audit_log", ADULTERA)}
    `);
    expect(
      before,
      "a simulação não reproduziu o privilégio — os casos abaixo seriam verdes por nada",
    ).toBe("DELETE,TRUNCATE,UPDATE");
  });

  it("the 0525 block cures the installation that followed the old recipe, with any paper name and PUBLIC", () => {
    const [adultera, writes, otherTable, diretos] = sondasDesfeitas(`
      create role inv_0525_worker nologin;
      grant select, insert, update, delete on all tables in schema public to inv_0525_worker;
      grant truncate on table public.api_audit_log to inv_0525_worker;
      grant delete on table public.api_audit_log to public;
      ${blockOf0525()}
      ${probePrivs("inv_0525_worker", "public.api_audit_log", ADULTERA)}
      ${probePrivs("inv_0525_worker", "public.api_audit_log", WRITES)}
      ${probePrivs("inv_0525_worker", "public.crm_leads", ["DELETE", "UPDATE"])}
      ${PROBE_GRANTS_DIRETOS}
    `);
    expect(adultera, "o papel do operador segue podendo adulterar a auditoria").toBe("");
    expect(writes, "o revoke foi largo demais: o worker deixou de gravar/ler auditoria").toBe(
      "INSERT,SELECT",
    );
    expect(otherTable, "o revoke vazou para outra tabela").toBe("DELETE,UPDATE");
    expect(diretos, "sobrou grant direto de UPDATE/DELETE/TRUNCATE fora do dono").toBe("");
  });

  it("the recipe in the guide, as published, leaves the agent_worker only with INSERT and SELECT in the audit", () => {
    const [adultera, writes, otherTable] = sondasDesfeitas(`
      ${receitaOfGuide()}
      ${probePrivs("agent_worker", "public.api_audit_log", ADULTERA)}
      ${probePrivs("agent_worker", "public.api_audit_log", WRITES)}
      ${probePrivs("agent_worker", "public.crm_leads", ["DELETE", "UPDATE"])}
    `);
    expect(adultera, "a receita do guia dá ao agent_worker poder de adulterar a auditoria").toBe(
      "",
    );
    expect(writes).toBe("INSERT,SELECT");
    expect(otherTable, "a receita deixou de dar ao worker o DML de que ele precisa").toBe(
      "DELETE,UPDATE",
    );
  });

  it("the recipe's agent_worker receives permission denied on DELETE — the error, not zero lines", () => {

    let error: string | null = null;
    try {
      sql(`
        begin;
        ${receitaOfGuide()}
        insert into public.api_audit_log (id, action) values ('25250000-0000-4000-8000-0000000000c1', 'inv.0525.alvo');
        set local role agent_worker;
        delete from public.api_audit_log where id = '25250000-0000-4000-8000-0000000000c1';
        rollback;
      `);
    } catch (err) {
      error = motivoDoErro(err);
    }
    expect(error, "agent_worker apagou linha de api_audit_log SEM erro").not.toBeNull();
    expect(error).toContain("permission denied for table api_audit_log");
  });
});
