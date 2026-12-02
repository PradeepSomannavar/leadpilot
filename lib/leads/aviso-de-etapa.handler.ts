
import type { EventHandler, EventRow, HandlerResult } from "@/lib/event-log/dispatcher";
import { normalizarIdioma } from "@/lib/i18n/idiomas";
import { createAdminClient } from "@/lib/supabase/admin";

import { corpoDoAvisoDeEtapa, tituloDoAvisoDeEtapa } from "./aviso-de-etapa";

const CONSUMER_KEY = "leads.aviso-de-etapa";

const result = (status: HandlerResult["status"], detail?: string): HandlerResult => ({
  consumer_key: CONSUMER_KEY,
  status,
  detail,
});


const failed = (detail: string): HandlerResult => ({ consumer_key: CONSUMER_KEY, status: "error", detail });

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value : null;
}

async function handle(row: EventRow): Promise<HandlerResult> {
  const leadId = row.entity_id;
  const stageId = text(row.payload?.to_stage_id);
  if (!leadId || !stageId) return result("skipped", "sem_etapa_de_destino");
  if (text(row.payload?.from_stage_id) === stageId) return result("skipped", "mesma_etapa");

  const admin = createAdminClient();

  // ⚠️ Organização junto do id: o client é service-role e ignora RLS.
  const { data: stage, error } = await admin
    .from("crm_stages")
    .select("name, avisar_na_central")
    .eq("id", stageId)
    .eq("organization_id", row.organization_id)
    .maybeSingle();
  if (error) return failed(`reading the stage failed: ${error.message}`);
  const read = stage as { name: string; avisar_na_central: boolean | null } | null;
  if (!read?.avisar_na_central) return result("skipped", "etapa_sem_aviso");

  const { data: org } = await admin
    .from("organizations")
    .select("locale")
    .eq("id", row.organization_id)
    .maybeSingle();
  const language = normalizarIdioma((org as { locale?: string | null } | null)?.locale);
  const title = tituloDoAvisoDeEtapa(read.name, language);



  const { data: alreadyOpen, error: errorOfSearch } = await admin
    .from("agent_inbox_items")
    .select("id")
    .eq("organization_id", row.organization_id)
    .eq("kind", "other")
    .eq("ref_kind", "lead")
    .eq("ref_id", leadId)
    .eq("status", "open")
    .eq("title", title)
    .limit(1);
  if (errorOfSearch) return failed(`looking up open notification failed: ${errorOfSearch.message}`);
  if ((alreadyOpen ?? []).length > 0) return result("skipped", "aviso_ja_aberto");

  const { error: errorOfInsert } = await admin.from("agent_inbox_items").insert({
    organization_id: row.organization_id,
    kind: "other",
    severity: "info",
    title: title,
    body: corpoDoAvisoDeEtapa(language),
    ref_kind: "lead",
    ref_id: leadId,
  });
  if (errorOfInsert) return failed(`notification didn't reach the Hub: ${errorOfInsert.message}`);
  return result("ok", "aviso_aberto");
}

export const avisoDeEtapaHandler: EventHandler = {
  key: CONSUMER_KEY,
  naOrgParada: "roda",
  events: ["lead.stage_changed"],
  handle,
};
