import { describe, expect, it } from "vitest";

import { sql } from "./gov-helpers";

function sqlstateOfStores(headersJson: string | null): string {
  const set = headersJson === null ? "" : `perform set_config('request.headers', $h$${headersJson}$h$, true);`;

  const output = sql(`
    create temp table if not exists guarda_resultado (sqlstate text);
    delete from guarda_resultado;
    do $t$
    begin
      ${set}
      perform public.fn_pgrst_recusar_replay_do_gateway();
      insert into guarda_resultado values ('00000');
    exception when others then
      insert into guarda_resultado values (sqlstate);
    end $t$;
    select 'SQLSTATE=' || sqlstate from guarda_resultado;
  `);
  return output.match(/SQLSTATE=[0-9A-Z]{5}/)?.[0] ?? `sem SQLSTATE na saída: ${output}`;
}


function uuidv7(ageMs: number): string {
  const hex = (Date.now() - ageMs).toString(16).padStart(12, "0");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-7abc-8def-0123456789ab`;
}

describe("0237 — Supabase gateway replay guard", () => {
  it("exists, it is not defined, and the three request roles can execute it (otherwise the guard becomes 5xx)", () => {
    const row = sql(`
      select p.prosecdef,
             has_function_privilege('anon', p.oid, 'EXECUTE'),
             has_function_privilege('authenticated', p.oid, 'EXECUTE'),
             has_function_privilege('service_role', p.oid, 'EXECUTE')
        from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.proname = 'fn_pgrst_recusar_replay_do_gateway';
    `).trim();
    expect(row).toBe("f|t|t|t");
  });

  it("request accepted more than 5 minutes ago receives PT409 (HTTP 409, which the gateway does not reexecute)", () => {
    const idOld = uuidv7(6 * 60 * 1000);
    expect(sqlstateOfStores(JSON.stringify({ "sb-request-id": idOld }))).toBe("SQLSTATE=PT409");
  });

  it("the eight of 2026-09-09 (the real case) receive PT409", () => {
    expect(sqlstateOfStores(JSON.stringify({ "sb-request-id": "01a08690-28dd-73b2-a7a5-823fb6f76ab1" }))).toBe(
      "SQLSTATE=PT409",
    );
  });

  it("recent request passes", () => {
    expect(sqlstateOfStores(JSON.stringify({ "sb-request-id": uuidv7(2_000) }))).toBe("SQLSTATE=00000");
  });

  it("without request header (call outside PostgREST) passes", () => {
    expect(sqlstateOfStores(null)).toBe("SQLSTATE=00000");
  });

  it("sb-request-id that is not UUIDv7 passes — the guard only decides when there is a moment to read", () => {
    expect(sqlstateOfStores(JSON.stringify({ "sb-request-id": "req-abc-123" }))).toBe("SQLSTATE=00000");
    expect(sqlstateOfStores(JSON.stringify({ "sb-request-id": "01a08690-28dd-43b2-a7a5-823fb6f76ab1" }))).toBe(
      "SQLSTATE=00000",
    );
  });

  it("header that is not JSON does not drop the request", () => {
    expect(sqlstateOfStores("isto não é json")).toBe("SQLSTATE=00000");
  });
});
