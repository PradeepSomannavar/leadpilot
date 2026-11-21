import { describe, expect, it } from "vitest";

import { lastLine, sql } from "./gov-helpers";

/** A tabela do módulo não instalado — é assim que o baseline a entrega. */
const TABELAS_DO_MODULO = ["public.honorarios_contratos", "public.honorarios_parcelas"];

describe("D7 — a cadeia de funções do módulo compila sem as tabelas", () => {
  it("o instrumento está vivo: com as tabelas ausentes, corpo inválido NÃO compila", () => {
    const saida = tentar(`
      set check_function_bodies = on;
      create or replace function public.sonda_d7_corpo_invalido()
        returns bigint language sql stable
        as $$ select count(*) from public.honorarios_parcelas $$;
    `);
    expect(
      saida,
      "a sonda D7 NASCEU (o `create` passou): check_function_bodies está desligado nesta sessão " +
        "e QUALQUER corpo compila — o gate seria verde sem medir nada",
    ).not.toBe("");
    expect(saida).toMatch(/does not exist/);
  });

  it("toda a cadeia de funções do módulo é recriada com check_function_bodies LIGADO e sem as tabelas", () => {
    // Um ÚNICO script, porque o `set` e a captura dos corpos são da mesma sessão: cada
    // chamada de `sql()` abre um psql novo, e tabela temporária não atravessa sessão.
    const saida = sql(`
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

    const [capturadas, tabelasAusem] = lastLine(saida).split("|");
    expect(
      Number(capturadas),
      "nenhuma função do módulo foi recriada — a cadeia sumiu do baseline",
    ).toBeGreaterThanOrEqual(2);
    expect(
      tabelasAusem,
      "as tabelas do módulo existiam no banco de teste: este caso não mediria 'sem as tabelas'",
    ).toBe("true");
  });

  it("o módulo entregue hoje tem função de NEGÓCIO, e não só a provisionadora", () => {
    const existe = sql(`
      select string_agg(proname, ', ' order by proname)
        from pg_proc
       where pronamespace = 'public'::regnamespace
         and proname like 'fn\\_honorarios\\_%';
    `);
    expect(existe).toContain("fn_honorarios_provisionar");
    expect(existe).toContain("fn_honorarios_parcela_pagar");
    // E as duas estão onde a tripla manda que estejam: no baseline.
    for (const tabela of TABELAS_DO_MODULO) {
      expect(sql(`select (to_regclass('${tabela}') is null)::text;`)).toBe("true");
    }
  });
});

/** Roda um script esperando FALHA; devolve a saída de erro, ou "" se passou. */
function tentar(script: string): string {
  try {
    sql(script);
    return "";
  } catch (e) {
    const erro = e as { stderr?: string; message?: string };
    return `${erro.stderr ?? ""}${erro.message ?? ""}`;
  }
}
