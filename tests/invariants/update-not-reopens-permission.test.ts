import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { lastLine, sql } from "./gov-helpers";

const BASELINE = readFileSync(join(process.cwd(), "supabase", "baseline.sql"), "utf8");


function permissionsOfCustomer(): string {
  return sql(`
    select coalesce(string_agg(t, E'\\n' order by t), '') from (
      select p.oid::regprocedure::text || ' | ' ||
             case when has_function_privilege('anon', p.oid, 'EXECUTE') then 'anon' else '' end ||
             case when has_function_privilege('authenticated', p.oid, 'EXECUTE') then ' authenticated' else '' end as t
        from pg_proc p
        join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.prokind = 'f'
         and (has_function_privilege('anon', p.oid, 'EXECUTE')
              or has_function_privilege('authenticated', p.oid, 'EXECUTE'))
    ) x;
  `);
}


function bodyOfDump(): string {
  const rows = BASELINE.split("\n");
  const end = rows.findIndex((l) => /^-- ---- .* \(migration \d+\) ----/.test(l));
  if (end <= 0) throw new Error("fronteira corpo/apêndice não encontrada no baseline");
  return rows.slice(0, end).join("\n");
}

describe("re-applying the baseline does not reopen permission", () => {
  it(
    "no public functions get EXECUTE for anon or authenticated mid-update",
    () => {
      const before = permissionsOfCustomer();


      expect(before.split("\n").filter(Boolean).length, "a sonda de permissão não achou função nenhuma").toBeGreaterThan(50);

      const r = spawnSync(
        "docker",
        ["exec", "-i", "-e", "PGOPTIONS=-c client_min_messages=warning", process.env.TEST_DB_CONTAINER!,
         "psql", "-U", "postgres", "-d", "postgres", "-q", "-f", "-"],
        { input: bodyOfDump(), encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
      );
      expect(r.error, "não consegui rodar o psql no contêiner").toBeUndefined();

      const after = permissionsOfCustomer();
      const rowsBefore = new Set(before.split("\n").filter(Boolean));
      const gained = after
        .split("\n")
        .filter(Boolean)
        .filter((l) => !rowsBefore.has(l));

      expect(
        gained,
        "A atualização REABRIU permissão que o clone já tinha fechado: até o revoke do apêndice chegar, " +
          "estas funções ficam alcançáveis por papel de cliente. Tire o GRANT do corpo do dump.\n",
      ).toEqual([]);
    },
    300_000,
  );
});
