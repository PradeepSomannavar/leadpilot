import { z } from "zod";
import type { EventHandler, EventRow, HandlerResult } from "@/lib/event-log/dispatcher";
import { createAdminClient } from "@/lib/supabase/admin";
import { processarConversao } from "./envio.handler";
import { lerRegistro } from "./registro-de-envio";
import { ehEventoDeEtapaMeta, lerRegraMetaDaEtapa } from "./regras-meta";

const KEY = "conversoes.etapa_meta";
const ignore = (detail: string): HandlerResult => ({
  consumer_key: KEY,
  status: "skipped",
  detail,
});

async function send(
  row: EventRow,
  event: `MetaEtapa:${string}`,
  occurredIn: string,
  eventMeta: string,
): Promise<HandlerResult> {
  const result = await processarConversao(row, { ocorridoEm: occurredIn, evento: event, eventoMeta: eventMeta });
  return { ...result, consumer_key: KEY };
}

async function handle(row: EventRow): Promise<HandlerResult> {
  if (!row.entity_id) return ignore("sem_entidade");
  const admin = createAdminClient();
  try {
    if (row.event_type === "ad_conversion.retry_requested") {
      const eventLocal = row.payload.event_name;
      if (!ehEventoDeEtapaMeta(eventLocal)) return ignore("outro_evento");
      const record = await lerRegistro(admin, row.organization_id, row.entity_id, eventLocal);
      if (record?.status === "sent") return ignore("ja_enviada");
      if (!record?.event_occurred_at || !record.meta_event_name)
        return ignore("sem_etapa_registrada");
      return await send(row, eventLocal, record.event_occurred_at, record.meta_event_name);
    }

    if (row.event_type !== "lead.stage_changed") return ignore("outro_evento");
    const stageId = z.uuid().safeParse(row.payload.to_stage_id);
    if (!stageId.success || !row.created_at || !Number.isFinite(Date.parse(row.created_at)))
      return ignore("sem_etapa_ou_data");

    const rule = await lerRegraMetaDaEtapa(admin, row.organization_id, stageId.data);
    if (!rule || !rule.enabled) return ignore("etapa_sem_regra_meta");
    if (!ehEventoDeEtapaMeta(rule.eventName)) return ignore("regra_invalida");

    const recordLocal = await lerRegistro(admin, row.organization_id, row.entity_id, rule.eventName);
    if (recordLocal?.status === "sent") return ignore("ja_enviada");
    if (recordLocal?.event_occurred_at && recordLocal.meta_event_name)
      return await send(
        row,
        rule.eventName,
        recordLocal.event_occurred_at,
        recordLocal.meta_event_name,
      );

    if (Date.parse(row.created_at) < Date.parse(rule.configuredAt))
      return ignore("anterior_a_configuracao");

    const { data: stage, error: errorStage } = await admin
      .from("crm_stages")
      .select("id")
      .eq("organization_id", row.organization_id)
      .eq("id", stageId.data)
      .eq("is_won", false)
      .eq("is_lost", false)
      .maybeSingle();
    if (errorStage) throw errorStage;
    if (!stage) return ignore("etapa_invalida");

    return await send(row, rule.eventName, row.created_at, rule.metaEvent);
  } catch {
    return {
      consumer_key: KEY,
      status: "retry",
      retry_at: new Date(Date.now() + 300_000).toISOString(),
      detail: "Couldn't process Meta's stage event. A new attempt has been scheduled.",
    };
  }
}

export const conversaoDeEtapaMetaHandler: EventHandler = {
  key: KEY,
  naOrgParada: "pula",
  events: ["lead.stage_changed", "ad_conversion.retry_requested"],
  handle,
};
