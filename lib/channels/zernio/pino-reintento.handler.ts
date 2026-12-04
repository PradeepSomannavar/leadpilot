import type { SupabaseClient } from "@supabase/supabase-js";

import type { EventHandler, EventRow, HandlerResult } from "@/lib/event-log/dispatcher";
import { logger } from "@/lib/logger";
import { enderecoAproximadoDoPino } from "@/lib/mapas/credencial";
import { corpoDaLocalizacao } from "@/lib/messaging/localizacao";
import { createAdminClient } from "@/lib/supabase/admin";

import { resolveZernioCreds } from "./credentials";
import { buscarLocalizacaoZernio, EVENTO_NOVA_BUSCA_DO_PINO } from "./localizacao";

const CONSUMER_KEY = "zernio.pino_reintento";
export const ESPERA_INICIAL_MS = 5_000;
export const INTERVALO_MS = 2 * 60_000;
export const DESISTE_APOS_MS = 15 * 60_000;

const result = (status: HandlerResult["status"], detail?: string, retryAt?: number): HandlerResult => ({
  consumer_key: CONSUMER_KEY,
  status,
  ...(detail ? { detail } : {}),
  ...(retryAt !== undefined ? { retry_at: new Date(retryAt).toISOString() } : {}),
});

function text(v: unknown): string | null {
  return typeof v === "string" && v.trim() ? v : null;
}

export async function tratarNovaBuscaDoPino(
  row: EventRow,
  deps: { admin?: SupabaseClient; agora?: () => number } = {},
): Promise<HandlerResult> {
  const nowLocal = deps.agora?.() ?? Date.now();
  const createdIn = row.created_at ? Date.parse(row.created_at) : nowLocal - DESISTE_APOS_MS;
  if (nowLocal - createdIn < ESPERA_INICIAL_MS) return result("retry", "espera_inicial", createdIn + ESPERA_INICIAL_MS);

  const p = (row.payload ?? {}) as Record<string, unknown>;
  const messageId = text(p.message_id);
  const accountId = text(p.account_id);
  const conversation = text(p.provider_conversation_id);
  const externalId = text(p.external_id);
  if (!messageId || !accountId || !conversation || !externalId) return result("skipped", "payload_incompleto");

  const admin = deps.admin ?? createAdminClient();
  // ⚠️ Service role: a organização vem do evento, nunca do payload.
  const { data: m, error } = await admin
    .from("messages")
    .select("id, type, metadata")
    .eq("organization_id", row.organization_id)
    .eq("id", messageId)
    .maybeSingle();
  if (error) return result("retry", `reading the message failed: ${error.message}`, nowLocal + INTERVALO_MS);
  const msg = m as { id: string; type: string; metadata: Record<string, unknown> | null } | null;
  if (!msg) return result("skipped", "mensagem_inexistente");
  if (msg.type === "location") return result("skipped", "ja_tem_coordenadas");

  const giveUp = nowLocal - createdIn >= DESISTE_APOS_MS;
  let location;
  try {
    const creds = await resolveZernioCreds(admin, { organizationId: row.organization_id, accountId });
    if (!creds) return result("skipped", "sem_credenciais");
    location = await buscarLocalizacaoZernio(creds, conversation, externalId);
  } catch (err) {
    if (giveUp) return result("skipped", "desistiu_api_fora");
    return result("retry", err instanceof Error ? err.message.slice(0, 120) : "falha", nowLocal + INTERVALO_MS);
  }
  if (!location) {
    return giveUp ? result("skipped", "sem_coordenadas") : result("retry", "sem_coordenadas_ainda", nowLocal + INTERVALO_MS);
  }

  const approximate = await enderecoAproximadoDoPino(admin, row.organization_id, location);
  const complete = approximate ? { ...location, aproximado: approximate } : location;
  const { error: ue } = await admin
    .from("messages")
    .update({ type: "location", body: corpoDaLocalizacao(complete), metadata: { ...(msg.metadata ?? {}), location: complete } })
    .eq("organization_id", row.organization_id)
    .eq("id", msg.id)
    .neq("type", "location");
  if (ue) return result("retry", `write failed: ${ue.message}`, nowLocal + INTERVALO_MS);
  logger.info("zernio: pino recuperado na nova busca", { organization_id: row.organization_id, message_id: msg.id });
  return result("ok", "pino_recuperado");
}

export const pinoReintentoHandler: EventHandler = {
  key: CONSUMER_KEY,
  naOrgParada: "pula",
  events: [EVENTO_NOVA_BUSCA_DO_PINO],
  handle: (row) => tratarNovaBuscaDoPino(row),
};
