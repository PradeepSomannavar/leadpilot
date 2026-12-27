import { describe, expect, it } from "vitest";

import { lastLine, sql } from "./gov-helpers";


const TABLES_OF_MODULE = ["public.honorarios_contratos", "public.honorarios_parcelas"];

describe("D7 — module function chain compiles without tables", () => {
  it("instrument is alive: missing tables, invalid body DOES NOT compile", () => {
    const output = attemptOperation(`
      set check_function_bodies = on;
      create or replace function public.sonda_d7_corpo_invalido()
        returns bigint language sql stable
        as $$ select count(*) from public.honorarios_parcelas $$;
    `);
    expect(
      output,
      "a sonda D7 NASCEU (o `create` passou): check_function_bodies está desligado nesta sessão " +
        "e QUALQUER corpo compila — o gate seria verde sem medir nada",
    ).not.toBe("");
    expect(output).toMatch(/does not exist/);
  });

  it("the entire module function chain is recreated with check_function_bodies ON and without the tables", () => {


    const output = sql(`
      create temporary table d7_defs as
        select pg_get_functiondef(p.oid) as def
          from pg_proc p
         where p.pronamespace = 'public'::regnamespace
           and p.proname like 'fn\\_honorarios\\_%';

      -- O estado do banco instalado SEM o módulo (D2/D3): as tabelas não existem.
      drop table if exists public.honorarios_parcelas, public.honorarios_contratos cascade;

      set check_function_bodies = on;

      -- O corpo que este invariante garante: sem a tabela, ele não pode ser criado.
      do $sonda$
      begin
        begin
          execute $q$
            create or replace function public.sonda_d7_corpo_invalido()
              returns bigint language sql stable
            as $$ select count(*) from public.honorarios_parcelas $$
          $q$;
          raise exception 'D7_CONTROLE_CEGO';
        exception when others then
          if sqlerrm = 'D7_CONTROLE_CEGO' then raise; end if;
        end;
      end $sonda$;

      -- A prova de D7: cada função do módulo, tal qual o banco a guardou, recriada sob a
      -- régua da migration (corpo analisado na criação) com as tabelas ausentes.
      do $recria$
      declare
        d record;
        n int := 0;
      begin
        for d in select def from d7_defs loop
          execute d.def;
          n := n + 1;
        end loop;
        if n = 0 then
          raise exception 'D7_CONTROLE_CEGO: nenhuma função do módulo capturada';
        end if;
      end $recria$;

      select (select count(*) from pg_proc
               where pronamespace = 'public'::regnamespace
                 and proname like 'fn\\_honorarios\\_%')
             || '|' ||
             (to_regclass('public.honorarios_contratos') is null
              and to_regclass('public.honorarios_parcelas') is null)::text;
    `);

    const [capturadas, tablesAusem] = lastLine(output).split("|");
    expect(
      Number(capturadas),
      "nenhuma função do módulo foi recriada — a cadeia sumiu do baseline",
    ).toBeGreaterThanOrEqual(2);
    expect(
      tablesAusem,
      "as tabelas do módulo existiam no banco de teste: este caso não mediria 'sem as tabelas'",
    ).toBe("true");
  });

  it("the module delivered today has a BUSINESS function, and not just provisioning", () => {
    const exists = sql(`
      select string_agg(proname, ', ' order by proname)
        from pg_proc
       where pronamespace = 'public'::regnamespace
         and proname like 'fn\\_honorarios\\_%';
    `);
    expect(exists).toContain("fn_honorarios_provisionar");
    expect(exists).toContain("fn_honorarios_parcela_pagar");

    for (const table of TABLES_OF_MODULE) {
      expect(sql(`select (to_regclass('${table}') is null)::text;`)).toBe("true");
    }
  });
});


function attemptOperation(script: string): string {
  try {
    sql(script);
    return "";
  } catch (e) {
    const error = e as { stderr?: string; message?: string };
    return `${error.stderr ?? ""}${error.message ?? ""}`;
  }
}
