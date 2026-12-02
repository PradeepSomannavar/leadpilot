import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { sql } from "./gov-helpers";

const container = process.env.TEST_DB_CONTAINER as string;
const MODULE = "sondakit";

const kit = readFileSync(path.join(process.cwd(), "hostgator-setup-kit/_common.sh"), "utf8");
const benignos = kit.match(/^BASELINE_ERROS_BENIGNOS='([^']+)'/m)?.[1];
if (!benignos) throw new Error("BASELINE_ERROS_BENIGNOS não encontrado em hostgator-setup-kit/_common.sh");
const BENIGNOS = new RegExp(benignos, "i");


const FOOTER = (() => {
  const baseline = readFileSync(path.join(process.cwd(), "supabase/baseline.sql"), "utf8");
  const rows = baseline
    .split("\n")
    .filter((l) => /^do \$f\$ begin perform public\.fn_(reaplicar|conferir)_modulos_instalados\(\); end \$f\$;$/.test(l));
  return rows;
})();


function applyKit(script: string): { inesperado: string[]; codigo: number | null } {
  const r = spawnSync("docker", ["exec", "-i", container, "psql", "-U", "postgres", "-d", "postgres", "-q", "-f", "-"], {
    input: script,
    encoding: "utf8",
  });
  const output = `${r.stdout}\n${r.stderr}`;
  const inesperado = output
    .split("\n")
    .filter((l) => /ERROR|FATAL/i.test(l))
    .filter((l) => !BENIGNOS.test(l));
  return { inesperado, codigo: r.status };
}

function provisionadora(body: string): void {
  sql(`
    create or replace function public.fn_${MODULE}_provisionar()
    returns void language plpgsql security definer set search_path = public as $prov$
    begin ${body} end $prov$;
    revoke execute on function public.fn_${MODULE}_provisionar() from public, anon, authenticated;
    grant execute on function public.fn_${MODULE}_provisionar() to service_role;`);
}

beforeAll(() => {
  provisionadora("perform 1;");
  sql(`insert into public.modulos_instalados (modulo) values ('${MODULE}') on conflict (modulo) do nothing;`);
});

afterAll(() => {
  sql(`delete from public.modulos_instalados where modulo = '${MODULE}';
       drop function if exists public.fn_${MODULE}_provisionar();`);
});

describe("the baseline footer, applied as the kit applies", () => {
  it("the footer has both calls, reapply BEFORE checking", () => {
    expect(FOOTER).toEqual([
      "do $f$ begin perform public.fn_reaplicar_modulos_instalados(); end $f$;",
      "do $f$ begin perform public.fn_conferir_modulos_instalados(); end $f$;",
    ]);
  });

  it("module are: the kit filter does not detect anything", () => {
    const r = applyKit(FOOTER.join("\n"));
    expect(r.inesperado).toEqual([]);
    expect(r.codigo).toBe(0);
  });

  it("broken module with the text that the kit swallows: the kit accuses, naming the module, and the suspension persists", () => {
    provisionadora(`raise exception 'relation "sonda" already exists';`);
    const r = applyKit(FOOTER.join("\n"));
    expect(r.inesperado).toHaveLength(1);
    expect(r.inesperado[0]).toContain(MODULE);

    expect(r.codigo).toBe(0);
    expect(sql(`select estado from public.modulos_instalados where modulo = '${MODULE}';`)).toBe("suspenso");
  });
});
