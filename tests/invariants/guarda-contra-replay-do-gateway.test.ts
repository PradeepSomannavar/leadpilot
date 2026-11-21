import { describe, expect, it } from "vitest";

import { sql } from "./gov-helpers";

function sqlstateDaGuarda(headersJson: string | null): string {
  const set = headersJson === null ? "" : `perform set_config('request.headers', $h$${headersJson}$h$, true);`;
  // psql -tA ainda imprime os rótulos de comando (CREATE TABLE, DELETE, DO); só a linha do SELECT interessa.
  const saida = sql(`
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
  return saida.match(/SQLSTATE=[0-9A-Z]{5}/)?.[0] ?? `sem SQLSTATE na saída: ${saida}`;
}

/** UUIDv7 cujo instante embutido é `agoraMs - idadeMs`. */
function uuidv7(idadeMs: number): string {
  const hex = (Date.now() - idadeMs).toString(16).padStart(12, "0");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-7abc-8def-0123456789ab`;
}

describe("0237 — guarda contra replay do gateway do Supabase", () => {
  it("existe, não é definer, e os três papéis de requisição podem executá-la (senão a guarda vira 5xx)", () => {
    const linha = sql(`
      select p.prosecdef,
             has_function_privilege('anon', p.oid, 'EXECUTE'),
             has_function_privilege('authenticated', p.oid, 'EXECUTE'),
             has_function_privilege('service_role', p.oid, 'EXECUTE')
        from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.proname = 'fn_pgrst_recusar_replay_do_gateway';
    `).trim();
    expect(linha).toBe("f|t|t|t");
  });

  it("requisição aceita há mais de 5 minutos recebe PT409 (HTTP 409, que o gateway não reexecuta)", () => {
    const idVelho = uuidv7(6 * 60 * 1000);
    expect(sqlstateDaGuarda(JSON.stringify({ "sb-request-id": idVelho }))).toBe("SQLSTATE=PT409");
  });

  it("as oito de 2026-09-09 (o caso real) recebem PT409", () => {
    expect(sqlstateDaGuarda(JSON.stringify({ "sb-request-id": "01a08690-28dd-73b2-a7a5-823fb6f76ab1" }))).toBe(
      "SQLSTATE=PT409",
    );
  });

  it("requisição recente passa", () => {
    expect(sqlstateDaGuarda(JSON.stringify({ "sb-request-id": uuidv7(2_000) }))).toBe("SQLSTATE=00000");
  });

  it("sem cabeçalho de requisição (chamada fora do PostgREST) passa", () => {
    expect(sqlstateDaGuarda(null)).toBe("SQLSTATE=00000");
  });

  it("sb-request-id que não é UUIDv7 passa — a guarda só decide quando há instante para ler", () => {
    expect(sqlstateDaGuarda(JSON.stringify({ "sb-request-id": "req-abc-123" }))).toBe("SQLSTATE=00000");
    expect(sqlstateDaGuarda(JSON.stringify({ "sb-request-id": "01a08690-28dd-43b2-a7a5-823fb6f76ab1" }))).toBe(
      "SQLSTATE=00000",
    );
  });

  it("cabeçalho que não é JSON não derruba a requisição", () => {
    expect(sqlstateDaGuarda("isto não é json")).toBe("SQLSTATE=00000");
  });
});
