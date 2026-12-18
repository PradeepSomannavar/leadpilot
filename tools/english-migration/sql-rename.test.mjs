import test from "node:test";
import assert from "node:assert/strict";
import { rename } from "./sql-rename.mjs";

test("qualified columns and quoted names retain their table context", () => {
  assert.equal(rename('select a."origem", b.origem from demandas a join contact_phones b on true;'),
    'select a."origin", b.source from requests a join contact_phones b on true;');
});
test("ambiguous enums", () => {
  for (const [table, old, expected] of [
    ["contacts", "fixo", "landline"], ["config_aviso_de_caso", "fixo", "fixed"],
    ["email_cadence_events", "aberto", "opened"], ["platform_settings", "aberto", "open"],
  ]) assert.ok(rename(`select '${old}' from ${table}`).includes(`'${expected}'`));
});
test("bucket, module, JSON and dynamic SQL", () => {
  assert.equal(rename(`select 'propostas', bucket_id = 'propostas';`), `select 'propostas', bucket_id = 'proposals';`);
  assert.equal(rename(`update organizations set interface_settings='{"preset":"completa","destinos":[]}';`),
    `update organizations set interface_settings='{"preset":"full","destinations":[]}';`);
  assert.equal(rename(`do $$ begin execute 'create trigger agencia_acesso_permanente before insert on %I'; end $$;`),
    `do $$ begin execute 'create trigger agency_permanent_access before insert on %I'; end $$;`);
});
test("lexical boundaries and derived objects", () => {
  const prefix = `-- demandas\n/* a /* demandas */ b */ select 'a; it''s demandas', demandas_extra;`;
  assert.equal(rename(prefix + "create policy tenant_isolation_demandas_all on demandas;"),
    prefix + "create policy tenant_isolation_requests_all on requests;");
  assert.throws(() => rename("select 'unterminated"), /Unclosed/);
});
test("multi-trigger ordering preserves firing order across UPDATE OF clauses", () => {
  const sql = [
    "CREATE TRIGGER trg_teto_nome_de_sessao_waha BEFORE INSERT OR UPDATE OF session_name ON public.channel_sessions FOR EACH ROW EXECUTE FUNCTION public.fn_a();",
    "CREATE TRIGGER trg_trava_canais_do_plano BEFORE INSERT OR UPDATE ON public.channel_sessions FOR EACH ROW EXECUTE FUNCTION public.fn_b();",
  ].join("\n");
  const out = rename(sql);
  assert.match(out, /CREATE TRIGGER t01_trg_waha_session_name_cap BEFORE INSERT OR UPDATE OF session_name ON public\.channel_sessions/);
  assert.match(out, /CREATE TRIGGER t02_trg_enforce_plan_channel_limit BEFORE INSERT OR UPDATE ON public\.channel_sessions/);
});
