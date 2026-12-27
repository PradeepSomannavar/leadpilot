import { execFileSync } from "node:child_process";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

const container = process.env.TEST_DB_CONTAINER;
const moldTwoApplications = process.env.TEST_DB_TEMPLATE;
const moldOneApplication = process.env.TEST_DB_TEMPLATE_UMA_APLICACAO;
if (!container || !moldTwoApplications || !moldOneApplication) {
  throw new Error(
    "TEST_DB_CONTAINER/TEST_DB_TEMPLATE/TEST_DB_TEMPLATE_UMA_APLICACAO ausentes — rode via `pnpm test:db` " +
      "(scripts/test-db.sh), que tira o molde de aplicação única entre o install e o update.",
  );
}

const DATABASE = "inv_travas_de_suporte_uma_aplicacao";

function psql(db: string, script: string): string {
  return execFileSync(
    "docker",
    ["exec", "-i", container as string, "psql", "-U", "postgres", "-d", db, "-v", "ON_ERROR_STOP=1", "-qtA", "-f", "-"],
    { input: script, encoding: "utf8" },
  ).trim();
}


const APPLICATIONS_OF_BASELINE = `
  select case when to_regclass('test_db.aplicacoes_do_baseline') is null then 'sem contador'
              else (select count(*)::text from test_db.aplicacoes_do_baseline) end;`;


const RULE = (gravavel: boolean) => `
  select c.oid, c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public' and c.relkind = 'r' and c.relrowsecurity
     and (exists (select 1 from pg_attribute a
                   where a.attrelid = c.oid and a.attname = 'organization_id' and not a.attisdropped)
          or c.relname = 'organizations')
     and ${gravavel ? "" : "not "}(has_table_privilege('authenticated', c.oid, 'insert')
          or has_table_privilege('authenticated', c.oid, 'update')
          or has_table_privilege('authenticated', c.oid, 'delete'))`;


const LOCK_CORRETA = `
  select p.polrelid, p.polname from pg_policy p
   where not p.polpermissive
     and p.polroles = array[(select oid from pg_roles where rolname = 'authenticated')]::oid[]
     and (   (p.polname = 'support_write_insert' and p.polcmd = 'a'
              and pg_get_expr(p.polwithcheck, p.polrelid) like '%fn_support_write_allowed(%')
          or (p.polname = 'support_write_update' and p.polcmd = 'w'
              and pg_get_expr(p.polqual, p.polrelid) like '%fn_support_write_allowed(%'
              and pg_get_expr(p.polwithcheck, p.polrelid) like '%fn_support_write_allowed(%')
          or (p.polname = 'support_write_delete' and p.polcmd = 'd'
              and pg_get_expr(p.polqual, p.polrelid) like '%fn_support_write_allowed(%'))`;

const SET_OF_TRAVAS = `
  select count(*) || '|' || coalesce(string_agg(c.relname || ':' || p.polname, ',' order by c.relname, p.polname), '')
    from pg_policy p join pg_class c on c.oid = p.polrelid join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public' and p.polname like 'support_write\\_%';`;

const TABLE_CREATED_BY_LAST = `
  with alvo as (${RULE(true)})
  select quote_ident(alvo.relname) from alvo
   where has_table_privilege('authenticated', alvo.oid, 'insert')
     and has_table_privilege('authenticated', alvo.oid, 'update')
     and has_table_privilege('authenticated', alvo.oid, 'delete')
     and exists (select 1 from pg_attribute a
                  where a.attrelid = alvo.oid and a.attname = 'organization_id' and not a.attisdropped)
     and not exists (select 1 from pg_attribute a
                      where a.attrelid = alvo.oid and a.attnum > 0 and not a.attisdropped
                        and a.attnotnull and not a.atthasdef and a.attidentity = '' and a.attgenerated = ''
                        and a.attname <> 'organization_id')
     -- A precondição do caso de INSERT: a TRAVA tem de ser a única coisa que
     -- pode recusar. Em support_readonly o ator é 'viewer' (fn_user_role_in_org);
     -- numa tabela em que TODA policy PERMISSIVA de insert exige papel
     -- (fn_role_at_least), a recusa viria do papel e o caso mediria a recusa
     -- errada. Por isso a cobaia precisa de ao menos UM caminho permissivo de
     -- insert sem papel (permissivas se somam por OR). As tabelas só com papel
     -- seguem medidas pelo catálogo acima (as três travas presentes); só não
     -- servem de cobaia aqui. (Achado com a 0448, a primeira tabela assim a ser
     -- a última criada.)
     and exists (select 1 from pg_policy p
                  where p.polrelid = alvo.oid and p.polpermissive and p.polcmd in ('a', '*')
                    and coalesce(pg_get_expr(p.polwithcheck, p.polrelid), pg_get_expr(p.polqual, p.polrelid), '')
                        not like '%fn_role_at_least(%')
   order by alvo.oid desc
   limit 1;`;

beforeAll(() => {

  psql(
    "template1",
    `drop database if exists ${DATABASE} with (force);\ncreate database ${DATABASE} template ${moldOneApplication};\n`,
  );
});

afterAll(() => {
  psql("template1", `drop database if exists ${DATABASE} with (force);\n`);
});

describe("support read-only mode locks — baseline applied ONCE", () => {
  describe("the instrument: the measured bank is from a baseline application", () => {
    it("the standard mold records TWO applications (the counter is alive)", () => {
      expect(
        psql(moldTwoApplications, APPLICATIONS_OF_BASELINE),
        "scripts/test-db.sh deixou de registrar cada aplicação do baseline em test_db.aplicacoes_do_baseline " +
          "(install + update = 2) — sem o contador, o caso seguinte não prova nada.",
      ).toBe("2");
    });

    it("the measured bank records ONE application (template taken between install and update)", () => {
      const applications = psql(DATABASE, APPLICATIONS_OF_BASELINE);
      expect(
        applications,
        `o molde $TEST_DB_TEMPLATE_UMA_APLICACAO registra ${applications} aplicação(ões) do baseline, e não 1: ` +
          "scripts/test-db.sh tem de tirá-lo DEPOIS do install e ANTES do update. Tirado depois do update, " +
          "este arquivo mede a atualização e fica verde mesmo quando a instalação nova difere dela.",
      ).toBe("1");
    });
  });

  it("every table in the scope writable by the session has the three restrictive locks", () => {
    const output = psql(
      DATABASE,
      `with alvo as (${RULE(true)}), trava as (${LOCK_CORRETA})
       select count(*) || '|' || coalesce(string_agg(relname, ',' order by relname)
                filter (where (select count(*) from trava t where t.polrelid = alvo.oid) <> 3), '')
         from alvo;`,
    );
    const [alcancadas, withoutThree] = output.split("|");


    expect(Number(alcancadas), "a regra de seleção não alcançou tabela nenhuma").toBeGreaterThan(0);
    expect(withoutThree, `tabelas sem as três travas corretas após UMA aplicação: ${withoutThree}`).toBe("");
  });

  it("server-only scope table continues without any locks support_write", () => {
    const output = psql(
      DATABASE,
      `with alvo as (${RULE(false)})
       select count(*) || '|' || coalesce(string_agg(relname, ',' order by relname)
                filter (where exists (select 1 from pg_policy p
                                       where p.polrelid = alvo.oid and p.polname like 'support_write\\_%')), '')
         from alvo;`,
    );
    const [alcancadas, withLock] = output.split("|");

    expect(Number(alcancadas), "nenhuma tabela de organização só do servidor foi encontrada").toBeGreaterThan(0);
    expect(withLock, `tabela só do servidor com trava support_write: ${withLock}`).toBe("");
  });

  it("one application and two applications reach the same set of locks", () => {
    const one = psql(DATABASE, SET_OF_TRAVAS);
    const two = psql(moldTwoApplications, SET_OF_TRAVAS);

    expect(Number(one.split("|")[0]), "nenhuma trava support_write em public").toBeGreaterThan(0);
    expect(one).toBe(two);
  });

  describe("behavior: applies to every table in the scope, including the last one created", () => {
    const actor = "f2740000-0000-4000-8000-000000000001";
    const session = "f2740000-0000-4000-8000-000000000002";
    const org = "f2740000-0000-4000-8000-000000000004";
    const orgB = "f2740000-0000-4000-8000-000000000005";

    let tableMemo: string | undefined;

    function table(): string {
      tableMemo ??= psql(DATABASE, TABLE_CREATED_BY_LAST);
      if (tableMemo === "") {
        throw new Error(
          "nenhuma tabela do escopo aceita uma linha só com organization_id e é gravável por authenticated",
        );
      }
      return `public.${tableMemo}`;
    }

    const semente = `begin;
insert into auth.users(id,email) values('${actor}','support-trava@invariant.test');
insert into auth.sessions(id,user_id,aal) values('${session}','${actor}','aal1');
insert into organizations(id,slug,display_name,legal_name) values('${org}','trava-a','A','A'),('${orgB}','trava-b','B','B');
insert into user_organizations(organization_id,user_id,role,accepted_at) values('${org}','${actor}','admin',now());
insert into platform_admins(user_id,granted_by,scope,mfa_required,reason) values('${actor}','${actor}','full',false,'Local test');`;

    const signIn = (modo: "full" | "support_readonly") => `
select fn_start_support('${actor}','${session}','${orgB}','${org}','${modo}',3600);
select set_config('request.jwt.claims','{"sub":"${actor}","session_id":"${session}","aal":"aal1"}',true);
do $$ begin
  if fn_support_context()->>'access_mode' is distinct from '${modo}' or fn_support_context()->>'status' <> 'active' then
    raise exception 'sessão de suporte não ficou ativa no modo ${modo}: %', fn_support_context();
  end if;
end $$;
set local role authenticated;`;

    function prove(body: string) {
      expect(psql(DATABASE, `${semente}\n${body}\nrollback;\nselect 'provado';`)).toContain("provado");
    }

    it("the last created scope table is found by the catalog", () => {
      expect(table()).toMatch(/^public\./);
    });

    it("read-only mode: insert is refused by lock", () =>
      prove(`${signIn("support_readonly")}
do $$ begin
  begin
    insert into ${table()}(organization_id) values ('${orgB}');
    raise exception 'insert passou em modo somente leitura';
  exception when insufficient_privilege then
    if sqlerrm not like '%support_write_insert%' then
      raise exception 'insert recusado por outro motivo: %', sqlerrm;
    end if;
  end;
end $$;`));

    it("read-only mode: update and delete do not reach the line", () =>
      prove(`insert into ${table()}(organization_id) values ('${orgB}');
select set_config('inv.ctid', (select ctid::text from ${table()} where organization_id = '${orgB}'), true);
${signIn("support_readonly")}
do $$ declare n int; begin
  update ${table()} set organization_id = organization_id where organization_id = '${orgB}';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'update alcançou % linha(s) em modo somente leitura', n; end if;
  delete from ${table()} where organization_id = '${orgB}';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'delete alcançou % linha(s) em modo somente leitura', n; end if;
end $$;
reset role;
do $$ begin
  if (select ctid::text from ${table()} where organization_id = '${orgB}') is distinct from current_setting('inv.ctid') then
    raise exception 'a linha mudou ou sumiu em modo somente leitura';
  end if;
end $$;`));

    it("full mode (control): insert, update and delete write to the same table", () =>
      prove(`${signIn("full")}
do $$ declare n int; begin
  insert into ${table()}(organization_id) values ('${orgB}');
  update ${table()} set organization_id = organization_id where organization_id = '${orgB}';
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'update em modo completo alcançou % linha(s)', n; end if;
  delete from ${table()} where organization_id = '${orgB}';
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'delete em modo completo alcançou % linha(s)', n; end if;
end $$;`));
  });
});
