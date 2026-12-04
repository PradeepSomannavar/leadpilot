import { afterEach, describe, expect, it } from "vitest";

import { sql } from "./gov-helpers";
import { provisionadorasDoCatalogo, violacoesDaForma } from "./molde-de-provisionadora";


const BODY_LIMPO = `
begin
  create table if not exists public.sonda_modulo_comanda (
    id uuid primary key default gen_random_uuid(),
    organization_id uuid not null references public.organizations(id) on delete cascade,
    total_cents bigint not null default 0
  );
  create index if not exists idx_sonda_modulo_comanda_org
    on public.sonda_modulo_comanda (organization_id);
  perform public.fn_proteger_modulo_provisionado();
end
`;

function createProvisionadora(opts: {
  nome: string;
  parametros?: string;
  corpo?: string;
  revogar?: boolean;
  concederA?: readonly string[];
}): void {
  const params = opts.parametros ?? "";
  const signature = `public.${opts.nome}(${params.replace(/\w+\s+/g, "")})`;
  sql(`
    create or replace function public.${opts.nome}(${params})
    returns void language plpgsql security definer set search_path = public
    as $prov$ ${opts.corpo ?? BODY_LIMPO} $prov$;
    ${
      opts.revogar === false
        ? ""
        : `revoke execute on function ${signature} from public, anon, authenticated;
           grant execute on function ${signature} to service_role;`
    }
    ${(opts.concederA ?? []).map((r) => `grant execute on function ${signature} to ${r};`).join("\n")}
  `);
}

function cleanSondas(): void {
  sql(`
    do $limpa$
    declare f record;
    begin
      for f in select p.oid::regprocedure as assinatura
                 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                where n.nspname = 'public' and p.proname like 'fn\\_sonda%\\_provisionar'
      loop
        execute format('drop function if exists %s cascade', f.assinatura);
      end loop;
    end $limpa$;
    drop table if exists public.sonda_modulo_comanda cascade;
  `);
}


function violationsOfCatalog() {
  return provisionadorasDoCatalogo().flatMap((p) => violacoesDaForma(p));
}

describe("scan: module provisioner respects the shape of ADR-0002 (D4)", () => {
  afterEach(cleanSondas);

  it("the actual catalog set is clean", () => {
    expect(violationsOfCatalog()).toEqual([]);
  });

  it("a well-behaved provisioner is FOUND and does not violate anything (empty control)", () => {
    createProvisionadora({ nome: "fn_sondamod_provisionar" });
    const found = provisionadorasDoCatalogo().find((p) => p.nome === "fn_sondamod_provisionar");
    expect(found, "a varredura não enxergou uma fn_*_provisionar que existe").toBeDefined();
    expect(violacoesDaForma(found!)).toEqual([]);
  });

  it("FAIL provisioner WITH PARAMETER (rule 1)", () => {
    createProvisionadora({
      nome: "fn_sondaparam_provisionar",
      parametros: "p_org uuid",
      corpo: "begin perform p_org; end",
    });
    const rules = violationsOfCatalog().map((v) => v.regra);
    expect(rules).toContain("sem parâmetro");
  });

  it("REPROVA provisionadora exposta a anon (regra 2, origem do default privileges)", () => {


    createProvisionadora({ nome: "fn_sondaexposta_provisionar", revogar: false });
    const v = violationsOfCatalog().filter((x) => x.fn.includes("fn_sondaexposta_provisionar"));
    expect(v.map((x) => x.regra)).toContain("execute só de service_role");
    expect(
      v.some((x) => x.detalhe.includes("`anon` EXECUTA")),
      `a varredura achou violação mas não a de anon: ${JSON.stringify(v)}`,
    ).toBe(true);
  });

  it("FAIL provisioner with EXECUTE to authenticated (rule 2)", () => {
    createProvisionadora({ nome: "fn_sondaauth_provisionar", concederA: ["authenticated"] });
    const v = violationsOfCatalog().filter((x) => x.fn.includes("fn_sondaauth_provisionar"));
    expect(
      v.some((x) => x.detalhe.includes("`authenticated` EXECUTA")),
      `authenticated com EXECUTE passou: ${JSON.stringify(v)}`,
    ).toBe(true);
  });

  it("FAIL provisioner with EXECUTE for PUBLIC — which `revoke from anon` does not remove (rule 2)", () => {


    createProvisionadora({ nome: "fn_sondapublic_provisionar" });
    sql(`grant execute on function public.fn_sondapublic_provisionar() to public;
         revoke execute on function public.fn_sondapublic_provisionar() from anon;`);
    const v = violationsOfCatalog().filter((x) => x.fn.includes("fn_sondapublic_provisionar"));
    expect(
      v.some((x) => x.detalhe.includes("PUBLIC tem EXECUTE")),
      `PUBLIC com EXECUTE passou — é a origem que \`revoke from anon\` não remove: ${JSON.stringify(v)}`,
    ).toBe(true);
  });

  it("FAIL body that WRITES in core table (rule 3)", () => {
    createProvisionadora({
      nome: "fn_sondanucleo_provisionar",
      corpo: `
        begin
          create table if not exists public.sonda_modulo_comanda (
            id uuid primary key default gen_random_uuid(),
            organization_id uuid not null references public.organizations(id) on delete cascade
          );
          update public.organizations set updated_at = now() where true;
        end
      `,
    });
    const v = violationsOfCatalog().filter((x) => x.fn.includes("fn_sondanucleo_provisionar"));
    expect(v.map((x) => x.regra)).toContain("corpo não escreve fora do módulo");
    expect(v.find((x) => x.regra === "corpo não escreve fora do módulo")?.detalhe).toContain(
      "organizations",
    );
  });

  it("DO NOT confuse foreign key to the core with writing to the core (control control)", () => {
    createProvisionadora({ nome: "fn_sondamod_provisionar" });
    const found = provisionadorasDoCatalogo().find((p) => p.nome === "fn_sondamod_provisionar");
    expect(
      violacoesDaForma(found!).filter((v) => v.regra === "corpo não escreve fora do módulo"),
      "`references public.organizations(id)` foi lido como escrita no núcleo",
    ).toEqual([]);
  });

  it("FAIL anyone who revoked from EVERYONE — including service_role (positive control)", () => {
    createProvisionadora({ nome: "fn_sondamuda_provisionar" });
    sql(`revoke execute on function public.fn_sondamuda_provisionar() from service_role;`);
    const v = violationsOfCatalog().filter((x) => x.fn.includes("fn_sondamuda_provisionar"));
    expect(v.map((x) => x.regra)).toContain("service_role PRECISA executar");
  });
});

describe("D5 protection routines exist and protect (migration 0325)", () => {
  afterEach(() => {
    sql(`drop table if exists public.sonda_protecao_0325 cascade;`);
  });

  it("an organization table created OUTSIDE the baseline is born unprotected", () => {

    sql(`create table public.sonda_protecao_0325 (
           id uuid primary key default gen_random_uuid(),
           organization_id uuid not null references public.organizations(id) on delete cascade);`);
    const state = sql(`
      select c.relrowsecurity::text || '|' || has_table_privilege('anon', c.oid, 'select')::text
             || '|' || (select count(*) from pg_policy p where p.polrelid = c.oid)::text
        from pg_class c join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and c.relname = 'sonda_protecao_0325';`);
    expect(state, "RLS desligada, anon lendo, zero policies — é o estado que a D5 descreve").toBe(
      "false|true|0",
    );
  });

  it("fn_proteger_modulo_provisionado() protects it, and is idempotent", () => {
    sql(`create table public.sonda_protecao_0325 (
           id uuid primary key default gen_random_uuid(),
           organization_id uuid not null references public.organizations(id) on delete cascade);`);
    const measure = () =>
      sql(`
        select c.relrowsecurity::text || '|' || has_table_privilege('anon', c.oid, 'select')::text
               || '|' || exists(select 1 from pg_policy p where p.polrelid = c.oid
                                 and p.polname = 'tenant_isolation_sonda_protecao_0325_all')::text
               || '|' || (select count(*) from pg_policy p where p.polrelid = c.oid
                           and p.polname like 'support\\_write\\_%')::text
          from pg_class c join pg_namespace n on n.oid = c.relnamespace
         where n.nspname = 'public' and c.relname = 'sonda_protecao_0325';`);

    sql(`select public.fn_proteger_modulo_provisionado();`);
    expect(measure(), "RLS ligada, anon fora, isolamento e as 3 travas do suporte").toBe(
      "true|false|true|3",
    );

    sql(`select public.fn_proteger_modulo_provisionado();`);
    expect(measure(), "a segunda chamada mudou algo — a rotina tem que convergir").toBe(
      "true|false|true|3",
    );
  });

  it("does not touch a table that has already decided on its own protection", () => {
    sql(`create table public.sonda_protecao_0325 (
           id uuid primary key default gen_random_uuid(),
           organization_id uuid not null references public.organizations(id) on delete cascade);
         alter table public.sonda_protecao_0325 enable row level security;`);
    sql(`select public.fn_proteger_tabelas_de_organizacao();`);
    const policies = sql(`select count(*)::text from pg_policy p
                           join pg_class c on c.oid = p.polrelid
                          where c.relname = 'sonda_protecao_0325'
                            and p.polname = 'tenant_isolation_sonda_protecao_0325_all';`);
    expect(policies, "a rotina criou a policy ampla numa tabela que já tinha RLS ligada").toBe("0");
  });

  it("routines are not executable by anon, authenticated nor service_role", () => {
    const out = sql(`
      select coalesce(string_agg(t, ', '), '') from (
        select p.proname || ':' || r.rolname as t
          from pg_proc p
          join pg_namespace n on n.oid = p.pronamespace
          cross join (values ('anon'), ('authenticated'), ('service_role')) as r(rolname)
         where n.nspname = 'public'
           and p.proname in ('fn_proteger_tabelas_de_organizacao',
                             'fn_proteger_modulo_provisionado',
                             'fn_aplicar_travas_de_suporte')
           and has_function_privilege(r.rolname, p.oid, 'EXECUTE')
      ) s;`);
    expect(
      out,
      "rotina de proteção alcançável por papel do PostgREST. Ela não é definer: chamada por " +
        "outro papel falharia no primeiro comando — mas o EXECUTE sai das duas origens assim mesmo.",
    ).toBe("");
  });
});
