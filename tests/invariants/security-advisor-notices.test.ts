import { describe, expect, it } from "vitest";

import { lastLine, sql } from "./gov-helpers";

function withoutSearchPath(): string[] {
  const out = sql(`
    select p.oid::regprocedure::text
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public'
       and not exists (
         select 1 from pg_depend d
          where d.classid = 'pg_proc'::regclass and d.objid = p.oid and d.deptype = 'e')
       and not exists (
         select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%')
     order by 1;
  `);
  return out.split("\n").filter((l) => l.trim() !== "");
}


function calls(role: string): string {
  return lastLine(sql(`
    set role ${role};
    do $$
    begin
      perform * from public.fn_resolve_inbound_number('+550000000000');
      perform set_config('tri.r', 'ok', false);
    exception when insufficient_privilege then
      perform set_config('tri.r', 'negado', false);
    end $$;
    select current_setting('tri.r');
  `));
}

describe("Security Advisor warnings (migration 0521)", () => {
  it("public functions inventory is not empty (empty guard)", () => {
    const total = Number(
      sql(`select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public';`),
    );
    expect(total).toBeGreaterThan(100);
  });

  it("no public function is without a fixed search_path", () => {
    expect(
      withoutSearchPath(),
      "Função sem `set search_path` — `create or replace function` sem a cláusula " +
        "apaga o `alter function ... set search_path` anterior. Ponha " +
        "`set search_path = ''` (ou `= public`) na própria definição, na migration " +
        "E no apêndice do baseline.",
    ).toEqual([]);
  });

  it("fn_resolve_inbound_number: authenticated and anon do not execute; service_role yes", () => {
    expect(calls("authenticated")).toBe("negado");
    expect(calls("anon")).toBe("negado");
    expect(calls("service_role")).toBe("ok");
  });

  it("CHECK validators continue to respond with empty search_path", () => {
    expect(
      sql(`select public.fn_degraus_de_lembrete_validos(array[15, 60])::text
               || ',' || public.fn_degraus_de_lembrete_validos(array[5])::text
               || ',' || public.fn_corpos_de_lembrete_validos('{"1":"oi"}'::jsonb)::text
               || ',' || public.fn_corpos_de_lembrete_validos('{"x":1}'::jsonb)::text;`),
    ).toBe("true,false,true,false");
  });
});
