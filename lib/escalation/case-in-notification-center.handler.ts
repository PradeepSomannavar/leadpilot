
import type { EventHandler, EventRow, HandlerResult } from "@/lib/event-log/dispatcher";
import { translate } from "@/lib/i18n/dicionario";
import { normalizeLanguage } from "@/lib/i18n/idiomas";
import { createAdminClient } from "@/lib/supabase/admin";

const CONSUMER_KEY = "escalacao.caso-na-central";
const WAIT_MS = 5 * 60 * 1000;

const result = (status: HandlerResult["status"], detail?: string): HandlerResult => ({
  consumer_key: CONSUMER_KEY,
  status,
  detail,
});

const tryOfNew = (detail: string): HandlerResult => ({
  consumer_key: CONSUMER_KEY,
  status: "retry",
  retry_at: new Date(Date.now() + WAIT_MS).toISOString(),
  detail,
});

async function open(row: EventRow, caseId: string): Promise<HandlerResult> {
  const admin = createAdminClient();



  const { data: caseValue, error } = await admin
    .from("agent_cases")
    .select("status")
    .eq("organization_id", row.organization_id)
    .eq("id", caseId)
    .maybeSingle();
  if (error) return tryOfNew(`reading the case failed: ${error.message}`);
  const status = (caseValue as { status?: string } | null)?.status;
  if (status !== "awaiting_human") return result("skipped", "caso_nao_espera_pessoa");


  const { data: alreadyOpen, error: errorFromSearch } = await admin
    .from("agent_inbox_items")
    .select("id")
    .eq("organization_id", row.organization_id)
    .eq("kind", "other")
    .eq("ref_kind", "agent_case")
    .eq("ref_id", caseId)
    .in("status", ["open", "ack"])
    .limit(1);
  if (errorFromSearch) return tryOfNew(`looking up open notification failed: ${errorFromSearch.message}`);
  if ((alreadyOpen ?? []).length > 0) return result("skipped", "aviso_ja_aberto");



  const { data: org } = await admin
    .from("organizations")
    .select("locale")
    .eq("id", row.organization_id)
    .maybeSingle();
  const language = normalizeLanguage((org as { locale?: string | null } | null)?.locale);

  const { error: errorOfInsert } = await admin.from("agent_inbox_items").insert({
    organization_id: row.organization_id,
    kind: "other",


    severity: "warn",
    title: translate("The AI asked the team for help", language),
    body: translate("Open the case to reply. The AI keeps assisting the client in the meantime.", language),
    ref_kind: "agent_case",
    ref_id: caseId,
  });
  if (errorOfInsert) return tryOfNew(`notification didn't reach the Hub: ${errorOfInsert.message}`);
  return result("ok", "aviso_aberto");
}

async function close(row: EventRow, caseId: string): Promise<HandlerResult> {
  const { data, error } = await createAdminClient()
    .from("agent_inbox_items")
    .update({ status: "resolved", resolved_at: new Date().toISOString() })
    .eq("organization_id", row.organization_id)
    .eq("kind", "other")
    .eq("ref_kind", "agent_case")
    .eq("ref_id", caseId)
    .in("status", ["open", "ack"])
    .select("id");
  if (error) return tryOfNew(`notification didn't leave the Hub: ${error.message}`);
  const closed = (data ?? []).length;
  return result(closed > 0 ? "ok" : "skipped", closed > 0 ? "aviso_resolvido" : "sem_aviso_aberto");
}

async function handle(row: EventRow): Promise<HandlerResult> {
  const caseId =
    (typeof row.payload?.case_id === "string" ? row.payload.case_id : null) ?? row.entity_id;
  if (!caseId) return result("skipped", "sem_caso");
  return row.event_type === "ai.case_opened" ? open(row, caseId) : close(row, caseId);
}

export const caseInCentralHandler: EventHandler = {
  key: CONSUMER_KEY,
  naOrgParada: "roda",
  events: ["ai.case_opened", "ai.case_closed"],
  handle,
};
