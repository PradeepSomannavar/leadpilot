import { type Context, assertNoError } from "../semear-demonstracao";

const CHANNEL = "c0e00000-0000-4000-8000-000000000001";
const WINDOW = "c0e10000-0000-4000-8000-000000000001";
const DAY = 24 * 60 * 60_000;

function inTime(days: number, h: number, m: number) {
  const sp = new Date(Date.now() - 3 * 60 * 60_000);
  return new Date(Date.UTC(sp.getUTCFullYear(), sp.getUTCMonth(), sp.getUTCDate() + days, h + 3, m)).toISOString();
}

export async function seed(c: Context) {
  const { db, org, sessao: session } = c;

  const base = (await db.from("channel_sessions").select("metadata").eq("id", session).single()).data as { metadata: Record<string, unknown> } | null;
  if (base?.metadata?.disabled === true) {
    assertNoError(await db.rpc("fn_definir_canal_desativado", { p_org: org, p_canal: session, p_desativado: false }), "retomar canal da base");
  }

  assertNoError(await db.from("channel_sessions").upsert({
    id: CHANNEL, organization_id: org, provider: "waha", waha_session_name: "bemviver-fisioterapia",
    webhook_secret_encrypted: "\\x00", status: "FAILED", phone_number: "+551140028933",
    display_name: "Fisioterapia Bem Viver", archived_at: null, last_health_check_at: null,
    metadata: { ai_gate: "allowlist", ai_gate_mode: "pre_go_live", ai_test_phone_numbers: [] },
  }, { onConflict: "id" }), "canal Fisioterapia");

  assertNoError(await db.from("agent_inbox_items").delete().eq("organization_id", org).eq("ref_id", CHANNEL), "limpar avisos do canal");

  assertNoError(await db.from("channel_schedules").delete().eq("organization_id", org).eq("channel_session_id", CHANNEL), "limpar janelas");
  assertNoError(await db.from("channel_schedules").insert({
    id: WINDOW, organization_id: org, channel_session_id: CHANNEL, status: "scheduled",
    starts_at: inTime(4, 22, 0), ends_at: new Date(Date.parse(inTime(4, 22, 0)) + DAY / 3).toISOString(),
    created_by: c.pessoa.helena,
  }), "janela de manutenção");
}
