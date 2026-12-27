
import type { SupabaseClient } from "@supabase/supabase-js";

import { phoneLookupVariants } from "@/lib/channels/phone-variants";
import { logger } from "@/lib/logger";


export interface NoticeChatIdentity {

  kind: string;

  phone: string | null;

  lid: string | null;
}


export interface InternalNoticeNumber {

  destino: string | null;

  jid: string | null;
  respostaWhatsappHabilitada?: boolean;

  sessaoId?: string | null;

  destinoModo?: string | null;

  whatsappsDaEquipe?: readonly (string | null)[] | null;
}


export const TTL_DO_CACHE_MS = 30_000;

const _cache = new Map<string, { at: number; valor: InternalNoticeNumber }>();


export function clearInternalNumberCache(): void {
  _cache.clear();
  _cacheFromCalendar.clear();
}

const _cacheFromCalendar = new Map<string, { at: number; valor: string | null }>();


export async function readSchedulingNoticeNumber(
  db: SupabaseClient,
  organizationId: string,
): Promise<string | null> {
  const nowLocal = Date.now();
  const inCache = _cacheFromCalendar.get(organizationId);
  if (inCache && nowLocal - inCache.at < TTL_DO_CACHE_MS) return inCache.valor;
  try {
    const r = await db
      .from("appointment_notice_settings")
      .select("usa_numero_do_aviso_de_caso:uses_case_notice_number, telefone_destino:destination_phone")
      .eq("organization_id", organizationId)
      .maybeSingle();
    if (r.error) throw new Error(r.error.message);
    const row = r.data as { usa_numero_do_aviso_de_caso?: boolean | null; telefone_destino?: string | null } | null;
    const value = row && row.usa_numero_do_aviso_de_caso === false ? (row.telefone_destino ?? null) : null;
    _cacheFromCalendar.set(organizationId, { at: nowLocal, valor: value });
    return value;
  } catch (err) {

    logger.warn("[aviso-interno] não foi possível ler o número do aviso de agendamento", {
      organizationId,
      causa: err instanceof Error ? err.message : String(err),
    });
    return null;
  }
}


export function isSchedulingNoticeChat(parsed: NoticeChatIdentity, destination: string | null): boolean {
  if (!destination) return false;
  return (parsed.kind === "phone" || parsed.kind === "lid") && !!parsed.phone &&
    phoneLookupVariants(destination).includes(parsed.phone);
}


export function isNoticeChat(parsed: NoticeChatIdentity, cfg: InternalNoticeNumber): boolean {
  if (!cfg.destino && !cfg.jid) return false;



  if ((parsed.kind === "phone" || parsed.kind === "lid") && parsed.phone && cfg.destino &&
      phoneLookupVariants(cfg.destino).includes(parsed.phone)) {
    return true;
  }



  if (parsed.kind === "lid" && parsed.lid && cfg.jid) {
    return cfg.jid === `${parsed.lid}@lid`;
  }

  return false;
}


export function isNoticeDestinationTeamMember(cfg: InternalNoticeNumber): boolean {
  if (cfg.destinoModo !== "responsavel" || !cfg.destino) return false;
  const ofDestination = phoneLookupVariants(cfg.destino);
  for (const number of cfg.whatsappsDaEquipe ?? []) {
    if (!number) continue;
    if (phoneLookupVariants(number).some((variant) => ofDestination.includes(variant))) return true;
  }
  return false;
}


async function readWhatsappsFromTeamFromOrg(
  db: SupabaseClient,
  organizationId: string,
): Promise<readonly string[] | null> {
  try {


    const r = await db
      .from("user_organizations")
      .select("whatsapp_e164")
      .eq("organization_id", organizationId)
      .is("revoked_at", null)
      .not("whatsapp_e164", "is", null);
    if (r.error) throw new Error(r.error.message);
    const rows = (r.data ?? []) as Array<{ whatsapp_e164: string | null }>;
    return rows.map((l) => l.whatsapp_e164).filter((n): n is string => typeof n === "string" && n !== "");
  } catch (err) {
    logger.warn("[aviso-interno] não foi possível ler os WhatsApps da equipe", {
      organizationId,
      causa: err instanceof Error ? err.message : String(err),
    });
    return null;
  }
}


export async function readInternalNoticeNumber(
  db: SupabaseClient,
  organizationId: string,
): Promise<InternalNoticeNumber> {
  const nowLocal2 = Date.now();
  const inCacheLocal = _cache.get(organizationId);
  if (inCacheLocal && nowLocal2 - inCacheLocal.at < TTL_DO_CACHE_MS) return inCacheLocal.valor;


  let data: unknown = null;
  try {
    const r = await db
      .from("case_notice_settings")
      .select("telefone_destino:destination_phone, destino_jid:destination_jid, resposta_whatsapp_habilitada:whatsapp_reply_enabled, channel_session_id, destino_modo:destination_mode")
      .eq("organization_id", organizationId)
      .maybeSingle();
    if (r.error) throw new Error(r.error.message);
    data = r.data;
  } catch (err) {

    logger.warn("[aviso-interno] não foi possível ler o número interno de avisos", {
      organizationId,
      causa: err instanceof Error ? err.message : String(err),
    });
    return { destino: null, jid: null, respostaWhatsappHabilitada: false, sessaoId: null };
  }

  const rowLocal = data as {
    telefone_destino?: string | null;
    destino_jid?: string | null;
    resposta_whatsapp_habilitada?: boolean | null;
    channel_session_id?: string | null;
    destino_modo?: string | null;
  } | null;
  const rawMode = rowLocal?.destino_modo ?? null;
  const mode = rawMode === "assignee" ? "responsavel" : rawMode === "fixed" ? "fixo" : rawMode;
  const valueLocal: InternalNoticeNumber = {
    destino: rowLocal?.telefone_destino ?? null,
    jid: rowLocal?.destino_jid ?? null,
    respostaWhatsappHabilitada: rowLocal?.resposta_whatsapp_habilitada === true,
    sessaoId: rowLocal?.channel_session_id ?? null,
    destinoModo: mode,


    whatsappsDaEquipe: mode === "responsavel" ? await readWhatsappsFromTeamFromOrg(db, organizationId) : null,
  };
  _cache.set(organizationId, { at: nowLocal2, valor: valueLocal });
  return valueLocal;
}

/** O CINTO DE SEGURANÇA, pela FICHA do contato — nunca a defesa principal. */
export async function isInternalNumberContact(
  db: SupabaseClient,
  organizationId: string,
  contactId: string,
): Promise<boolean> {
  const cfg = await readInternalNoticeNumber(db, organizationId);
  const fromCalendar = await readSchedulingNoticeNumber(db, organizationId);
  if (!cfg.destino && !cfg.jid && !fromCalendar) return false;



  let data: unknown = null;
  try {
    const r = await db
      .from("contacts")
      .select("phone_number, wa_lid")
      .eq("organization_id", organizationId)
      .eq("id", contactId)
      .maybeSingle();
    if (r.error) throw new Error(r.error.message);
    data = r.data;
  } catch (err) {
    logger.warn("[aviso-interno] cinto de segurança não pôde ler o contato", {
      organizationId,
      causa: err instanceof Error ? err.message : String(err),
    });
    return false;
  }
  if (!data) return false;

  const rowLocal2 = data as { phone_number?: string | null; wa_lid?: string | null };
  const chat: NoticeChatIdentity = {
    kind: rowLocal2.phone_number ? "phone" : "lid",
    phone: rowLocal2.phone_number ?? null,
    lid: rowLocal2.wa_lid ?? null,
  };


  const ofNoticeOfCase = !isNoticeDestinationTeamMember(cfg) && isNoticeChat(chat, cfg);
  return ofNoticeOfCase || isSchedulingNoticeChat(chat, fromCalendar);
}


export async function isInternalNoticeNumber(
  db: SupabaseClient,
  organizationId: string,
  parsed: NoticeChatIdentity,
): Promise<boolean> {


  if (parsed.kind !== "phone" && parsed.kind !== "lid") return false;
  if (isNoticeChat(parsed, await readInternalNoticeNumber(db, organizationId))) return true;
  return isSchedulingNoticeChat(parsed, await readSchedulingNoticeNumber(db, organizationId));
}


export async function recordIgnoredMessage(
  db: SupabaseClient,
  organizationId: string,
  context: { direction: "inbound" | "outbound"; sessionId: string | null },
): Promise<void> {
  logger.info("[ingest] mensagem do número interno de avisos ignorada", {
    organizationId,
    direction: context.direction,
    sessionId: context.sessionId,
  });
  try {
    const { error } = await db.rpc("fn_count_ignored_message" as never, {
      p_org: organizationId,
    } as never);
    if (error) {
      logger.warn("[aviso-interno] contador de mensagens ignoradas não avançou", {
        organizationId,
        causa: error.message,
      });
    }
  } catch (err) {
    logger.warn("[aviso-interno] contador de mensagens ignoradas não avançou", {
      organizationId,
      causa: err instanceof Error ? err.message : String(err),
    });
  }
}
