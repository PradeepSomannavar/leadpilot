import { z } from "zod";
import type { EventHandler, EventRow, HandlerResult } from "@/lib/event-log/dispatcher";
import { createAdminClient } from "@/lib/supabase/admin";
import type { NomeDoEvento } from "@/lib/plataformas-de-anuncio/types";
import { processarConversao } from "./envio.handler";
import { lerRegistro } from "./registro-de-envio";
import { canalAtende, canalDoLead, ehEventoDeEtapa, lerRegraDaEtapa } from "./regras-google";

const KEY = "conversoes.qualificacao";
const ignore = (detail: string): HandlerResult => ({
  consumer_key: KEY,
  status: "skipped",
  detail,
});

async function send(
  row: EventRow,
  event: string,
  occurredIn: string,
  googleActionId: string,
): Promise<HandlerResult> {
  const result = await processarConversao(row, {
    ocorridoEm: occurredIn,
    googleActionId,
    evento: event as NomeDoEvento,
  });
  return { ...result, consumer_key: KEY };
}

async function handle(row: EventRow): Promise<HandlerResult> {
  if (!row.entity_id) return ignore("sem_entidade");
  const admin = createAdminClient();
  try {
    if (row.event_type === "ad_conversion.retry_requested") {
      const eventLocal = row.payload.event_name;
      if (!ehEventoDeEtapa(eventLocal)) return ignore("outro_evento");
      const record = await lerRegistro(
        admin,
        row.organization_id,
        row.entity_id,
        eventLocal as NomeDoEvento,
      );
      if (record?.status === "sent") return ignore("ja_enviada");
      if (!record?.event_occurred_at || !record.google_action_id)
        return ignore("sem_qualificacao_registrada");
      return await send(row, eventLocal, record.event_occurred_at, record.google_action_id);
    }

    if (row.event_type !== "lead.stage_changed") return ignore("outro_evento");
    const stageId = z.uuid().safeParse(row.payload.to_stage_id);
    if (!stageId.success || !row.created_at || !Number.isFinite(Date.parse(row.created_at)))
      return ignore("sem_etapa_ou_data");

    const rule = await lerRegraDaEtapa(admin, row.organization_id, stageId.data);
    if (!rule || !rule.enabled) return ignore("etapa_sem_qualificacao");

    const recordLocal = await lerRegistro(
      admin,
      row.organization_id,
      row.entity_id,
      rule.eventName as NomeDoEvento,
    );
    if (recordLocal?.status === "sent") return ignore("ja_enviada");
    if (recordLocal?.event_occurred_at && recordLocal.google_action_id)
      return await send(
        row,
        rule.eventName,
        recordLocal.event_occurred_at,
        recordLocal.google_action_id,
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

    if (rule.channel !== "todos") {
      const channelLocal = await canalDoLead(admin, row.organization_id, row.entity_id);
      if (!canalAtende(rule.channel, channelLocal)) return ignore("canal_fora_da_regra");
    }

    return await send(row, rule.eventName, row.created_at, rule.googleActionId);
  } catch {
    return {
      consumer_key: KEY,
      status: "retry",
      retry_at: new Date(Date.now() + 300_000).toISOString(),
      detail: "Couldn't process the stage's conversion. A new attempt has been scheduled.",
    };
  }
}

export const conversaoDeQualificacaoHandler: EventHandler = {
  key: KEY,
  naOrgParada: "pula",
  events: ["lead.stage_changed", "ad_conversion.retry_requested"],
  handle,
};
