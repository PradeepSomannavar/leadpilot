import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { motivoDoErro, sql } from "./psql-transporte";

const BASELINE = readFileSync(join(process.cwd(), "supabase", "baseline.sql"), "utf8");

const LABEL_0258 =
  "-- ---- o audit log perde UPDATE, DELETE e TRUNCATE nos papéis do PostgREST (migration 0258) ----";


function blockOf0258(): string {
  const start = BASELINE.indexOf(LABEL_0258);
  if (start === -1) throw new Error("rótulo da 0258 não encontrado no baseline");
  if (BASELINE.indexOf(LABEL_0258, start + 1) !== -1) throw new Error("rótulo da 0258 repetido no baseline");
  const end = BASELINE.indexOf("\n-- ---- ", start + LABEL_0258.length);
  if (end === -1) throw new Error("fim do bloco da 0258 não encontrado");
  return BASELINE.slice(start, end);
}


const DEFAULT_ACL_OF_SUPABASE =
  "grant all on table public.api_audit_log to anon, authenticated, service_role;";

const ROLES = ["anon", "authenticated", "service_role"] as const;


const BRAND = "SONDA|";

function sondasDesfeitas(body: string): string[] {
  return sql(`begin;\n${body}\nrollback;`)
    .split("\n")
    .filter((row) => row.startsWith(BRAND))
    .map((row) => row.slice(BRAND.length));
}


const PROBE_GRANTS = `
  select '${BRAND}' || coalesce(string_agg(grantee || ':' || privilege_type, ',' order by grantee, privilege_type), '')
    from information_schema.role_table_grants
   where table_schema = 'public' and table_name = 'api_audit_log'
     and privilege_type in ('DELETE', 'UPDATE', 'TRUNCATE')
     and grantee in ('anon', 'authenticated', 'service_role', 'PUBLIC');`;

const PROBE_EFETIVA = `
  select '${BRAND}' || coalesce(string_agg(p.papel || ':' || p.priv, ',' order by p.papel, p.priv), '')
    from (select papel, priv
            from unnest(array['anon', 'authenticated', 'service_role']) papel,
                 unnest(array['UPDATE', 'DELETE', 'TRUNCATE']) priv) p
   where has_table_privilege(p.papel, 'public.api_audit_log', p.priv);`;

const ROW = "25800000-0000-4000-8000-0000000000c1";


function errorOf(script: string): string | null {
  try {
    sql(script);
    return null;
  } catch (err) {
    return motivoDoErro(err);
  }
}

describe("migration 0258 under default Supabase table ACL", () => {
  it("control: WITHOUT the 0258 block, the simulation reproduces the defect (grants and DELETE 1)", () => {
    const [grants, efetiva, deleted] = sondasDesfeitas(`
      ${DEFAULT_ACL_OF_SUPABASE}
      ${PROBE_GRANTS}
      ${PROBE_EFETIVA}
      insert into public.api_audit_log (id, action) values ('${ROW}', 'inv.0258.controle');
      set local role service_role;
      with d as (delete from public.api_audit_log where id = '${ROW}' returning 1)
      select '${BRAND}' || count(*) from d;
    `);

    for (const role of ROLES) {
      expect(grants, `a simulação não deu DELETE a ${role}`).toContain(`${role}:DELETE`);
      expect(grants, `a simulação não deu UPDATE a ${role}`).toContain(`${role}:UPDATE`);
    }
    expect(efetiva).toContain("service_role:DELETE");
    expect(deleted, "service_role não apagou a linha — a simulação não reproduz o Supabase").toBe("1");
  });

  it("WITH the 0258 block, none of the three roles have UPDATE/DELETE/TRUNCATE — neither direct nor inherited", () => {
    const [grants, efetiva] = sondasDesfeitas(`
      ${DEFAULT_ACL_OF_SUPABASE}
      ${blockOf0258()}
      ${PROBE_GRANTS}
      ${PROBE_EFETIVA}
    `);
    expect(grants, "grant concedido sobreviveu ao bloco da 0258").toBe("");
    expect(efetiva, "privilégio efetivo sobreviveu ao bloco da 0258").toBe("");
  });

  for (const [command, dml] of [
    ["DELETE", `delete from public.api_audit_log where id = '${ROW}'`],
    ["UPDATE", `update public.api_audit_log set action = 'adulterado' where id = '${ROW}'`],
    ["TRUNCATE", "truncate public.api_audit_log"],
  ] as const) {
    it(`service_role receives permission denied on ${command} — the error, not zero lines`, () => {


      const error = errorOf(`
        begin;
        ${DEFAULT_ACL_OF_SUPABASE}
        ${blockOf0258()}
        insert into public.api_audit_log (id, action) values ('${ROW}', 'inv.0258.alvo');
        set local role service_role;
        ${dml};
        rollback;
      `);
      expect(error, `service_role executou ${command} em api_audit_log SEM erro`).not.toBeNull();
      expect(error).toContain("permission denied for table api_audit_log");
    });
  }

  it("INSERT and SELECT remain standing for all three (the revoke is not too wide)", () => {


    const [efetiva, inseridas] = sondasDesfeitas(`
      ${DEFAULT_ACL_OF_SUPABASE}
      ${blockOf0258()}
      select '${BRAND}' || string_agg(p.papel || ':' || p.priv, ',' order by p.papel, p.priv)
        from (select papel, priv
                from unnest(array['anon', 'authenticated', 'service_role']) papel,
                     unnest(array['INSERT', 'SELECT']) priv) p
       where has_table_privilege(p.papel, 'public.api_audit_log', p.priv);
      set local role service_role;
      insert into public.api_audit_log (id, action) values ('${ROW}', 'inv.0258.insert');
      select '${BRAND}' || count(*) from public.api_audit_log where id = '${ROW}';
    `);
    expect(efetiva).toBe(
      "anon:INSERT,anon:SELECT,authenticated:INSERT,authenticated:SELECT,service_role:INSERT,service_role:SELECT",
    );
    expect(inseridas).toBe("1");
  });

  it("legitimate purge keeps deleting when called by service_role", () => {


    const [deleted, remained] = sondasDesfeitas(`
      ${DEFAULT_ACL_OF_SUPABASE}
      ${blockOf0258()}
      insert into public.api_audit_log (id, action, created_at)
        values ('${ROW}', 'inv.0258.vencida', now() - interval '400 days');
      set local role service_role;
      select '${BRAND}' || public.fn_expurgar_auditoria_vencida(90, 10000);
      select '${BRAND}' || count(*) from public.api_audit_log where id = '${ROW}';
    `);
    expect(Number(deleted), "o expurgo não apagou nada").toBeGreaterThanOrEqual(1);
    expect(remained, "a linha vencida sobreviveu ao expurgo").toBe("0");
  });

  it("`on delete set null` FKs continue to work when service_role deletes org, user and token", () => {
    const [after] = sondasDesfeitas(`
      ${DEFAULT_ACL_OF_SUPABASE}
      ${blockOf0258()}
      insert into auth.users (id, email) values ('25800000-0000-4000-8000-000000000001', 'fk-0258@invariant.test');
      insert into public.organizations (id, slug, legal_name, display_name)
        values ('25800000-0000-4000-8000-0000000000a1', 'inv-0258-fk', 'Inv 0258', 'Inv 0258');
      insert into public.api_tokens (id, organization_id, created_by, name, prefix, token_hash)
        values ('25800000-0000-4000-8000-0000000000b1', '25800000-0000-4000-8000-0000000000a1',
                '25800000-0000-4000-8000-000000000001', 'inv', 'tok_inv0258', '\\x00');
      insert into public.api_audit_log (id, organization_id, actor_user_id, actor_api_token_id, action)
        values ('${ROW}', '25800000-0000-4000-8000-0000000000a1', '25800000-0000-4000-8000-000000000001',
                '25800000-0000-4000-8000-0000000000b1', 'inv.0258.fk');
      -- no Supabase quem apaga auth.users é o GoTrue, que também não é dono do audit
      grant delete on auth.users to service_role;
      grant delete on public.api_tokens, public.organizations to service_role;
      set local role service_role;
      delete from public.api_tokens where id = '25800000-0000-4000-8000-0000000000b1';
      delete from public.organizations where id = '25800000-0000-4000-8000-0000000000a1';
      delete from auth.users where id = '25800000-0000-4000-8000-000000000001';
      select '${BRAND}' || coalesce(organization_id::text, 'null') || ',' || coalesce(actor_user_id::text, 'null')
             || ',' || coalesce(actor_api_token_id::text, 'null')
        from public.api_audit_log where id = '${ROW}';
    `);
    expect(after, "a linha de auditoria sumiu ou não perdeu as referências").toBe("null,null,null");
  });
});
