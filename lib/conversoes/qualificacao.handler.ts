/** O consumidor das conversões de ETAPA do Google Ads. */
import { z } from "zod";
import type { EventHandler, EventRow, HandlerResult } from "@/lib/event-log/dispatcher";
import { createAdminClient } from "@/lib/supabase/admin";
import type { NomeDoEvento } from "@/lib/plataformas-de-anuncio/types";
import { processarConversao } from "./envio.handler";
import { lerRegistro } from "./registro-de-envio";
import { canalAtende, canalDoLead, ehEventoDeEtapa, lerRegraDaEtapa } from "./regras-google";

const KEY = "conversoes.qualificacao";
const ignorar = (detail: string): HandlerResult => ({
  consumer_key: KEY,
  status: "skipped",
  detail,
});

async function enviar(
  row: EventRow,
  evento: string,
  ocorridoEm: string,
  googleActionId: string,
): Promise<HandlerResult> {
  const resultado = await processarConversao(row, {
    ocorridoEm,
    googleActionId,
    evento: evento as NomeDoEvento,
  });
  return { ...resultado, consumer_key: KEY };
}

async function handle(row: EventRow): Promise<HandlerResult> {
  if (!row.entity_id) return ignorar("sem_entidade");
  const admin = createAdminClient();
  try {
    if (row.event_type === "ad_conversion.retry_requested") {
      const evento = row.payload.event_name;
      if (!ehEventoDeEtapa(evento)) return ignorar("outro_evento");
      const registro = await lerRegistro(
        admin,
        row.organization_id,
        row.entity_id,
        evento as NomeDoEvento,
      );
      if (registro?.status === "sent") return ignorar("ja_enviada");
      if (!registro?.event_occurred_at || !registro.google_action_id)
        return ignorar("sem_qualificacao_registrada");
      return await enviar(row, evento, registro.event_occurred_at, registro.google_action_id);
    }

    if (row.event_type !== "lead.stage_changed") return ignorar("outro_evento");
    const etapaId = z.uuid().safeParse(row.payload.to_stage_id);
    if (!etapaId.success || !row.created_at || !Number.isFinite(Date.parse(row.created_at)))
      return ignorar("sem_etapa_ou_data");

    const regra = await lerRegraDaEtapa(admin, row.organization_id, etapaId.data);
    if (!regra || !regra.enabled) return ignorar("etapa_sem_qualificacao");

    const registro = await lerRegistro(
      admin,
      row.organization_id,
      row.entity_id,
      regra.eventName as NomeDoEvento,
    );
    if (registro?.status === "sent") return ignorar("ja_enviada");
    if (registro?.event_occurred_at && registro.google_action_id)
      return await enviar(
        row,
        regra.eventName,
        registro.event_occurred_at,
        registro.google_action_id,
      );

    if (Date.parse(row.created_at) < Date.parse(regra.configuredAt))
      return ignorar("anterior_a_configuracao");

    const { data: etapa, error: erroEtapa } = await admin
      .from("crm_stages")
      .select("id")
      .eq("organization_id", row.organization_id)
      .eq("id", etapaId.data)
      .eq("is_won", false)
      .eq("is_lost", false)
      .maybeSingle();
    if (erroEtapa) throw erroEtapa;
    if (!etapa) return ignorar("etapa_invalida");

    if (regra.channel !== "todos") {
      const canal = await canalDoLead(admin, row.organization_id, row.entity_id);
      if (!canalAtende(regra.channel, canal)) return ignorar("canal_fora_da_regra");
    }

    return await enviar(row, regra.eventName, row.created_at, regra.googleActionId);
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
