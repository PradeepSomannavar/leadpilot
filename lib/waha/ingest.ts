import { createHmac, timingSafeEqual } from "node:crypto";
import { lancarFalhaDeIngestao } from "@/lib/waha/falha-transitoria";

import type { SupabaseClient } from "@supabase/supabase-js";

import { audit } from "@/lib/audit";
import { descartarSessaoQueNuncaPareou } from "@/lib/channels/descartar-sem-parear";
import { sincronizarSaudeDaConexao } from "@/lib/channels/health";
import { marcarConversaComMensagem } from "@/lib/channels/marcar-conversa";
import { gravarReacaoDeMensagem } from "@/lib/channels/reacao";
import { aplicarEfeitosPosEntrada } from "@/lib/channels/pos-entrada";
import { ORIGEM_DO_WHATSAPP_OPERADOR } from "@/lib/channels/origem-do-negocio";
import { garantirLeadDaConversa } from "@/lib/leads/nascimento-do-lead";
import {
  MOTIVO_COMANDO_OFF,
  pausarIaDuravelmente,
  pausarIaPorAtendimentoManual,
  type FalhaDaPausa,
} from "@/lib/escalacao/atendimento-manual";
import { agenteAceitaComandoDeCelular, lerComandoDeControle } from "@/lib/escalacao/comando-de-canal";
import { devolverAtendimentoAoAgente } from "@/lib/escalacao/retomada";
import { getWahaClient } from "@/lib/waha/client";
import { acelerarPipelineDeEventos } from "@/lib/dev/kick-local-pipeline";
import { canonicalPhoneBR } from "@/lib/channels/phone-variants";
import { estamparAtribuicaoDoContato, metadataDoAnuncio } from "@/lib/leads/atribuicao-de-anuncio";
import { ancoraCtwaDaMensagem } from "@/lib/leads/prova-meta-lead-submitted";
import { extrairAtribuicaoWaha } from "@/lib/waha/atribuicao-de-anuncio";
import { criarIngestDeGrupoDb, gravarMensagemDeGrupo } from "@/lib/grupos/ingest";
import type { RemetenteDeGrupo } from "@/lib/messaging/remetente-de-grupo";
import { previaDaMensagem } from "@/lib/messaging/previa-da-mensagem";
import { PREVIA_DA_APAGADA_PELO_CONTATO } from "@/lib/messaging/texto-retido";
import { corpoDaLocalizacao, lerLocalizacao, type Localizacao } from "@/lib/messaging/localizacao";
import { semAssinatura } from "@/lib/messaging/assinatura";
import type { createAdminClient } from "@/lib/supabase/admin";
import { ackToStatus } from "@/lib/types/messaging";
import { fraseDaFalhaDeCanal } from "@/lib/channels/frases-de-falha";
import { emitirFalhaDeEntrega, telefoneDoEmbed, type EmbedDoContato } from "@/lib/messaging/falha-de-entrega";
import type { WahaEnvelope, WahaPayload } from "@/lib/waha/envelope";
import { bareWaMessageId, chatIdFromWaMessageId, wahaEchoExternalIds } from "@/lib/waha/message-id";
import { logger } from "@/lib/logger";
import { numeroJaAquecido } from "@/lib/ai/pacing-knobs";
import { nomeDeArquivoLimpo } from "@/lib/messaging/media/nome-de-arquivo";
import {
  ehNumeroInternoDeAviso,
  registrarMensagemIgnorada,
  type ChatIdentidade,
} from "@/lib/escalacao/numero-interno-de-aviso";
import { consumirRespostaDoSuporteNoWhatsApp } from "@/lib/escalacao/resposta-whatsapp-ao-caso";

export type Admin = ReturnType<typeof createAdminClient>;

function notifyPauseNotStored(failure: FalhaDaPausa): Promise<void> {
  return audit({
    action: "ai.pausa_nao_gravada",
    organizationId: failure.organizationId,
    resourceType: "conversation",
    resourceId: failure.conversationId,
    metadata: {
      canal: failure.canal ?? "waha",
      motivo: failure.motivo,
      detalhe: failure.detalhe ?? null,
    },
  });
}


const WINDOW_OF_ECHO_MS = 60_000;

const STATUS_OF_SENDING_OUR = ["queued", "sending", "sent", "delivered", "read"];

async function ehEcoDeEnvioNosso(
  admin: Admin,
  organizationId: string,
  conversationId: string,
  p: WahaPayload,
): Promise<boolean> {
  const since = new Date(Date.now() - WINDOW_OF_ECHO_MS).toISOString();
  const { data, error } = await admin
    .from("messages")
    .select("id, body, type, external_id, status")
    .eq("organization_id", organizationId)
    .eq("conversation_id", conversationId)
    .eq("direction", "outbound")
    .in("sent_via", ["ai", "user", "automation", "system"])
    .in("status", STATUS_OF_SENDING_OUR)
    .gte("updated_at", since)
    .limit(20);

  if (error) {
    console.error("[waha.ingest] checagem de eco falhou", error.message);
    return false;
  }

  const bodyLocal = (p.body ?? "").trim();
  const idOfEcho = p.id ?? null;
  const tailOfEcho = idOfEcho === null ? null : bareWaMessageId(idOfEcho);
  const idsOfMessage = idOfEcho === null ? [] : tailOfEcho === idOfEcho ? [idOfEcho] : [idOfEcho, tailOfEcho];

  for (const row of data ?? []) {
    const l = row as {
      body: string | null;
      type?: string | null;
      external_id?: string | null;
      status?: string | null;
    };

    if (l.external_id != null && idsOfMessage.includes(l.external_id)) return true;

    if (l.external_id != null) continue;

    if (p.type && p.type !== "chat") {
      if ((l.type ?? "chat") !== "chat") return true;
      continue;
    }
    const stored = (l.body ?? "").trim();
    if (bodyLocal.length > 0 && (stored === bodyLocal || stored === semAssinatura(bodyLocal).trim())) return true;
  }
  return false;
}

interface Session {
  id: string;
  organization_id: string;
  waha_session_name?: string | null;
}

export type { WahaEnvelope, WahaPayload } from "@/lib/waha/envelope";

export type ChatIdentity =
  | { kind: "phone"; phone: string; lid: null }
  | { kind: "lid"; phone: null; lid: string }
  | { kind: "group"; phone: null; lid: null }
  | { kind: "unknown"; phone: null; lid: null };

function withoutSuffixOfChat(chatId: string): string {
  const afterBreak =
    Math.max(
      chatId.lastIndexOf("\n"),
      chatId.lastIndexOf("\r"),
      chatId.lastIndexOf("\u2028"),
      chatId.lastIndexOf("\u2029"),
    ) + 1;
  const atSign = chatId.indexOf("@", afterBreak);
  return atSign === -1 ? chatId : chatId.slice(0, atSign);
}


export function parseChatId(chatId: string): ChatIdentity {
  if (chatId.endsWith("@g.us")) return { kind: "group", phone: null, lid: null };
  if (chatId.endsWith("@lid")) {
    return { kind: "lid", phone: null, lid: withoutSuffixOfChat(chatId) };
  }
  if (chatId.endsWith("@c.us") || chatId.endsWith("@s.whatsapp.net")) {
    const digits = withoutSuffixOfChat(chatId).replace(/^\+/, "");
    if (!/^\d{8,15}$/.test(digits)) return { kind: "unknown", phone: null, lid: null };
    return { kind: "phone", phone: "+" + digits, lid: null };
  }
  return { kind: "unknown", phone: null, lid: null };
}

function isAddressable(parsed: ChatIdentity): boolean {
  return parsed.kind === "phone" || parsed.kind === "lid";
}

function suffixOfChatId(chatId: string): string {
  const at = chatId.lastIndexOf("@");
  if (at !== -1) return chatId.slice(at);
  return chatId === "" ? "(vazio)" : "(sem @)";
}

async function notifyChatNotRecognized(
  admin: Admin,
  organizationId: string,
  sessionId: string,
  chatId: string,
  direction: "inbound" | "outbound",
): Promise<void> {
  const { error } = await admin.rpc("emit_event" as never, {
    p_event_type: "whatsapp.chat_id_not_recognized",
    p_entity_kind: "channel_session",
    p_entity_id: sessionId,
    p_payload: { sufixo: suffixOfChatId(chatId), direction },
    p_metadata: { severity: "warn" },
    p_organization_id: organizationId,
  } as never);
  if (error) {
    console.error("[waha.ingest] o aviso de chat não reconhecido também falhou", error.message);
  }
}


export function verifyHmacSha512(
  rawBody: string,
  signatureHeader: string | null,
  secret: string,
): boolean {
  if (!signatureHeader) return false;
  const expected = createHmac("sha512", secret).update(rawBody, "utf8").digest("hex");
  const got = signatureHeader.replace(/^sha512=/i, "").trim();
  if (got.length !== expected.length) return false;
  try {
    return timingSafeEqual(Buffer.from(got, "hex"), Buffer.from(expected, "hex"));
  } catch {
    return false;
  }
}

export function previewFromMessage(p: WahaPayload): string {
  return previaDaMensagem(bodyOf(p), resolveMessageType(p));
}

export function mediaUrlOf(p: WahaPayload): string | null {
  return p.mediaUrl ?? p.media?.url ?? null;
}

export function mediaMimeOf(p: WahaPayload): string | null {
  return p.mimetype ?? p.media?.mimetype ?? null;
}

export function mediaFilenameOf(p: WahaPayload): string | null {
  return nomeDeArquivoLimpo(p.media?.filename);
}

export function dataDoTimestamp(timestamp: number | null | undefined, nowLocal: string): string {
  if (typeof timestamp !== "number" || !Number.isFinite(timestamp) || timestamp <= 0) {
    return nowLocal;
  }
  const ms =
    timestamp >= 1e16
      ? timestamp / 1e6 // nanossegundos
      : timestamp >= 1e11
        ? timestamp
        : timestamp * 1000;
  const d = new Date(ms);
  return Number.isNaN(d.getTime()) ? nowLocal : d.toISOString();
}

const WA_TYPE_MAP: Record<string, string> = {
  chat: "text",
  text: "text",
  ptt: "audio",
  audio: "audio",
  image: "image",
  video: "video",
  document: "document",
  sticker: "sticker",
  location: "location",
  vcard: "contact",
  contact: "contact",
  multi_vcard: "contact",
  reaction: "reaction",
};

function mapWahaMessageType(raw: string | undefined): string {
  if (!raw) return "text";
  return WA_TYPE_MAP[raw.toLowerCase()] ?? "text";
}

const NOWEB_MESSAGE_KEY_TYPE: Record<string, string> = {
  stickerMessage: "sticker",
  imageMessage: "image",
  videoMessage: "video",
  ptvMessage: "video",
  audioMessage: "audio",
  documentMessage: "document",
  documentWithCaptionMessage: "document",
  contactMessage: "contact",
};

export function resolveMessageType(p: WahaPayload): string {
  if (p.type) return mapWahaMessageType(p.type);
  if (localizacaoDoPayload(p)) return "location";
  const msg = p._data?.message;
  if (msg && typeof msg === "object") {
    for (const [key, mapped] of Object.entries(NOWEB_MESSAGE_KEY_TYPE)) {
      if (key in msg) return mapped;
    }
  }
  const mime = mediaMimeOf(p);
  if (mime) {
    if (mime === "image/webp") return "sticker";
    if (mime.startsWith("image/")) return "image";
    if (mime.startsWith("video/")) return "video";
    if (mime.startsWith("audio/")) return "audio";
    return "document";
  }
  return "text";
}

export function notifyNameOf(p: WahaPayload): string | null {
  return p._data?.notifyName ?? p._data?.pushName ?? null;
}

export function localizacaoDoPayload(p: WahaPayload): Localizacao | null {
  const direct = lerLocalizacao(p.location);
  if (direct) return direct;
  const msg = p._data?.message;
  if (!msg || typeof msg !== "object") return null;
  const m = msg as { locationMessage?: unknown; liveLocationMessage?: unknown };
  const pin = m.locationMessage ?? m.liveLocationMessage;
  if (!pin || typeof pin !== "object") return null;
  const o = pin as Record<string, unknown>;
  return lerLocalizacao({
    latitude: o.degreesLatitude,
    longitude: o.degreesLongitude,
    name: o.name,
    address: o.address,
  });
}

export function bodyOf(p: WahaPayload): string | null {
  const pinLocal = localizacaoDoPayload(p);
  if (pinLocal) return corpoDaLocalizacao(pinLocal);
  if (p.body) return p.body;
  const msg = p._data?.message;
  if (!msg || typeof msg !== "object") return null;
  const cm = (msg as { contactMessage?: unknown }).contactMessage;
  if (cm && typeof cm === "object") {
    const o = cm as { vcard?: string; displayName?: string };
    if (o.vcard) return o.vcard;
    if (o.displayName) return o.displayName;
  }
  return null;
}

export function telefoneAlternativoDe(p: WahaPayload): string | null {
  return phoneOfJid(p._data?.key?.remoteJidAlt ?? p._data?.key?.participantAlt ?? null);
}

export function identidadeDoRemetente(p: WahaPayload, parsed: ChatIdentity): ChatIdentidade {
  return parsed.kind === "lid" ? { ...parsed, phone: telefoneAlternativoDe(p) } : parsed;
}

function phoneOfJid(rawLocal: string | null | undefined): string | null {
  if (!rawLocal) return null;
  if (rawLocal.length > 128) return null;
  if (!rawLocal.endsWith("@s.whatsapp.net") && !rawLocal.endsWith("@c.us")) return null;
  const withoutSuffix = rawLocal.slice(0, rawLocal.indexOf("@"));
  let digitsLocal = "";
  for (const ch of withoutSuffix) {
    if (ch >= "0" && ch <= "9") digitsLocal += ch;
  }
  if (digitsLocal.length < 8 || digitsLocal.length > 15) return null;
  return `+${digitsLocal}`;
}

function firstText(...valuesLocal: unknown[]): string | null {
  for (const v of valuesLocal) if (typeof v === "string" && v.length > 0) return v;
  return null;
}

const LID_OF_SENDER = /^\d{5,40}$/;
const PHONE_OF_SENDER = /^\+\d{8,15}$/;

export function remetenteDoGrupo(p: WahaPayload): RemetenteDeGrupo | null {
  const authorRaw = firstText(p.participant, p.author, p._data?.key?.participant);
  const { lid, phone } = identityOfParticipant(authorRaw, firstText(p._data?.key?.participantAlt));
  const nameLocal = notifyNameOf(p)?.trim().slice(0, 200) || null;

  if (!nameLocal && !phone && !lid) return null;
  return { name: nameLocal, phone, lid };
}

function identityOfParticipant(
  jidRaw: string | null,
  altRaw: string | null,
): { lid: string | null; phone: string | null } {
  const authorLocal = jidRaw ? jidRaw.replace(/:\d+@/, "@") : null;
  const id = authorLocal && authorLocal.length <= 128 ? parseChatId(authorLocal) : null;

  const ofAuthor = id?.kind === "phone" ? canonicalPhoneBR(id.phone) : null;
  const ofAlt = phoneOfJid(altRaw);
  const phoneLocal = [ofAuthor, ofAlt ? canonicalPhoneBR(ofAlt) : null].find(
    (t): t is string => !!t && PHONE_OF_SENDER.test(t),
  );
  const lid = id?.kind === "lid" && LID_OF_SENDER.test(id.lid) ? id.lid : null;
  return { lid: lid ?? null, phone: phoneLocal ?? null };
}

export function mencoesDoGrupo(p: WahaPayload): RemetenteDeGrupo[] {
  const context = contextOfBaileys(p);
  const list = context?.mentionedJid;
  if (!Array.isArray(list)) return [];
  const mentions: RemetenteDeGrupo[] = [];
  const seenItems = new Set<string>();
  for (const item of list) {
    if (typeof item !== "string") continue;
    const { lid, phone } = identityOfParticipant(item, null);
    if (lid === null && phone === null) continue;
    const keyLocal = lid !== null ? `lid:${lid}` : `phone:${phone}`;
    if (seenItems.has(keyLocal)) continue;
    seenItems.add(keyLocal);
    mentions.push({ name: null, phone, lid });
    if (mentions.length >= 50) break;
  }
  return mentions;
}


function groupOfSending(p: WahaPayload, chatId: string): string | null {
  for (const c of [chatId, p.to, p.from]) {
    if (typeof c === "string" && c.endsWith("@g.us")) return c;
  }
  return null;
}

async function ingestMessageOfGroup(
  admin: Admin,
  session: Session,
  p: WahaPayload,
  groupChatId: string,
  direction: "inbound" | "outbound",
): Promise<void> {
  if (!p.id) return;
  const now = new Date().toISOString();
  try {
    await gravarMensagemDeGrupo(criarIngestDeGrupoDb(admin as unknown as SupabaseClient), {
      organizationId: session.organization_id,
      channelSessionId: session.id,
      groupChatId,
      direction,
      externalId: p.id,
      type: resolveMessageType(p),
      body: bodyOf(p),
      mediaUrl: mediaUrlOf(p),
      mediaMime: mediaMimeOf(p),
      temMidia: p.hasMedia === true,
      sentAt: dataDoTimestamp(p.timestamp, now),
      remetente: direction === "inbound" ? remetenteDoGrupo(p) : null,
      mencoes: mencoesDoGrupo(p),
      rawType: p.type ?? null,
    });
  } catch (err) {
    logger.error("waha.ingest: mensagem de grupo não gravada", {
      organization_id: session.organization_id,
      direcao: direction,
      detail: err instanceof Error ? err.message : String((err as { message?: unknown })?.message ?? err),
    });
  }
}

async function upsertContact(
  admin: Admin,
  orgId: string,
  parsed: ChatIdentity,
  chatId: string,
  notifyName: string | null,
  phoneAlt: string | null = null,
): Promise<string | null> {
  // ALLOWLIST, não denylist — e a diferença aqui não é estilo.
  if (!isAddressable(parsed)) return null;
  const { data, error } = await admin.rpc("fn_upsert_wa_contact" as never, {
    p_org: orgId,
    p_kind: parsed.kind,
    p_phone: parsed.kind === "phone"
      ? canonicalPhoneBR(parsed.phone)
      : phoneAlt
        ? canonicalPhoneBR(phoneAlt)
        : null,
    p_lid: parsed.kind === "lid" ? parsed.lid : null,
    p_chat_id: chatId,
    p_notify: notifyName,
  } as never);
  if (error) {
    lancarFalhaDeIngestao("fn_upsert_wa_contact", error);
  }
  return (data as string) ?? null;
}

async function upsertConversation(
  admin: Admin,
  orgId: string,
  contactId: string,
  sessionId: string,
): Promise<string | null> {
  const { data, error } = await admin.rpc("fn_upsert_wa_conversation" as never, {
    p_org: orgId,
    p_contact: contactId,
    p_session: sessionId,
  } as never);
  if (error) {
    lancarFalhaDeIngestao("fn_upsert_wa_conversation", error);
  }
  return (data as string) ?? null;
}

async function markConversation(
  admin: Admin,
  organizationId: string,
  convId: string,
  direction: "inbound" | "outbound",
  preview: string,
  at: string,
): Promise<void> {
  await marcarConversaComMensagem(admin as unknown as SupabaseClient, {
    organizationId,
    conversationId: convId,
    direction,
    preview,
    at,
    canal: "waha",
  });
}

async function messageIngestedByExternalId(
  admin: Admin,
  orgId: string,
  externalId: string,
): Promise<{ id: string; contact_id: string; body: string | null } | null> {
  const { data, error } = await admin
    .from("messages")
    .select("id, contact_id, body")
    .eq("organization_id", orgId)
    .eq("external_id", externalId)
    .eq("direction", "inbound")
    .maybeSingle();
  if (error) {
    logger.warn("waha.ingest: dedup sem ler mensagem existente", { detail: error.message });
    return null;
  }
  return data ?? null;
}

function objectSimple(v: unknown): Record<string, unknown> | null {
  return typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

function textNotEmpty(v: unknown): string | null {
  return typeof v === "string" && v !== "" ? v : null;
}

export function ehReacao(p: WahaPayload): boolean {
  return p.type === "reaction" || objectSimple(p.reaction) !== null;
}

function contextOfBaileys(p: WahaPayload): Record<string, unknown> | null {
  const msg = objectSimple(p._data?.message);
  if (!msg) return null;
  const directLocal = objectSimple(msg.contextInfo);
  if (directLocal) return directLocal;
  for (const value of Object.values(msg)) {
    const ctx = objectSimple(objectSimple(value)?.contextInfo);
    if (ctx) return ctx;
  }
  return null;
}

function citationOfPayload(p: WahaPayload): { id: string; texto: string | null } | null {
  const directLocal2 = objectSimple(p.replyTo);
  const contextLocal = contextOfBaileys(p);
  const id = textNotEmpty(directLocal2?.id) ?? textNotEmpty(contextLocal?.stanzaId);
  if (!id) return null;
  const quoted = objectSimple(contextLocal?.quotedMessage);
  const text =
    textNotEmpty(directLocal2?.body) ??
    textNotEmpty(quoted?.conversation) ??
    textNotEmpty(objectSimple(quoted?.extendedTextMessage)?.text) ??
    null;
  return { id, texto: text };
}

async function resolveMessageQuoted(
  admin: Admin,
  organizationId: string,
  conversationId: string,
  citationId: string,
  chatId: string,
): Promise<string | null> {
  const shapes = wahaEchoExternalIds(citationId, chatId);
  const { data, error } = await admin
    .from("messages")
    .select("id")
    .eq("organization_id", organizationId)
    .eq("conversation_id", conversationId)
    .in("external_id", shapes)
    .limit(1)
    .maybeSingle();
  if (error) {
    logger.warn("waha.ingest: não consegui ler a mensagem citada", { detail: error.message });
  }
  if (data) return (data as { id: string }).id;

  const bare = bareWaMessageId(citationId);
  if (bare.length < 16) return null;
  const { data: bySuffix, error: errorSuffix } = await admin
    .from("messages")
    .select("id")
    .eq("organization_id", organizationId)
    .eq("conversation_id", conversationId)
    .like("external_id", `%\\_${bare}`)
    .limit(1)
    .maybeSingle();
  if (errorSuffix) {
    logger.warn("waha.ingest: não consegui ler a mensagem citada por sufixo", { detail: errorSuffix.message });
  }
  return (bySuffix as { id: string } | null)?.id ?? null;
}

export function externalIdDeEntrada(p: WahaPayload): string | null {
  return p.id ?? null;
}

export function externalIdDeSaida(p: WahaPayload): string | null {
  return p.id ? bareWaMessageId(p.id) : null;
}

async function handleInbound(
  admin: Admin,
  session: Session,
  p: WahaPayload,
  requestId: string,
): Promise<void> {
  if (ehReacao(p)) return;
  const chatId = p.from ?? "";
  const parsed = parseChatId(chatId);
  if (parsed.kind === "group") {
    await ingestMessageOfGroup(admin, session, p, chatId, "inbound");
    return;
  }
  if (!p.id) return;
  const text = bodyOf(p);
  if (!text && !mediaUrlOf(p) && !p.hasMedia) return;
  if (!isAddressable(parsed)) {
    await notifyChatNotRecognized(admin, session.organization_id, session.id, chatId, "inbound");
    return;
  }

  if (await consumirRespostaDoSuporteNoWhatsApp(admin, {
    organizationId: session.organization_id,
    channelSessionId: session.id,
    identidade: identidadeDoRemetente(p, parsed),
    direction: "inbound",
    texto: text,
    externalId: p.id,
  })) {
    return;
  }

  const contactId = await upsertContact(
    admin,
    session.organization_id,
    parsed,
    chatId,
    notifyNameOf(p),
    telefoneAlternativoDe(p),
  );
  if (!contactId) return;

  const assignment = extrairAtribuicaoWaha(p._data?.message);
  if (assignment) await estamparAtribuicaoDoContato(admin, session.organization_id, contactId, assignment);

  const conversationId = await upsertConversation(admin, session.organization_id, contactId, session.id);
  if (!conversationId) return;

  const citation = citationOfPayload(p);
  const quotedId = citation
    ? await resolveMessageQuoted(admin, session.organization_id, conversationId, citation.id, chatId)
    : null;

  const now = new Date().toISOString();
  const nameOfFile = mediaFilenameOf(p);
  const { data: insertedMessage, error: insertErr } = await admin
    .from("messages")
    .insert({
      organization_id: session.organization_id,
      conversation_id: conversationId,
      channel_session_id: session.id,
      contact_id: contactId,
      external_id: externalIdDeEntrada(p),
      type: resolveMessageType(p),
      direction: "inbound",
      status: "delivered",
      ack: p.ack ?? null,
      body: text,
      media_url: mediaUrlOf(p),
      media_mime: mediaMimeOf(p),
      sent_via: "external_device",
      sent_at: dataDoTimestamp(p.timestamp, now),
      delivered_at: now,
      reply_to_message_id: quotedId,
      metadata: {
        raw_type: p.type,
        ack_name: p.ackName,
        ...(localizacaoDoPayload(p) ? { location: localizacaoDoPayload(p) } : {}),
        ...(citation?.texto && !quotedId ? { reply_to_body: citation.texto } : {}),
        ...metadataDoAnuncio(assignment),
        ...ancoraCtwaDaMensagem(assignment),
        ...(nameOfFile ? { media_filename: nameOfFile } : {}),
      },
    })
    .select("id")
    .maybeSingle();

  if (insertErr && insertErr.code !== "23505") {
    lancarFalhaDeIngestao("messages.insert inbound", insertErr);
  }
  if (insertErr?.code === "23505") {
    logger.info("waha.ingest: inbound ja ingerido, dedup por external_id", {
      organization_id: session.organization_id,
      conversation_id: conversationId,
      external_id: p.id,
      direcao: "inbound",
    });
    const existing = await messageIngestedByExternalId(admin, session.organization_id, p.id);
    if (existing) {
      try {
        await acelerarPipelineDeEventos(admin, {
          organizationId: session.organization_id,
          contactId: existing.contact_id,
          messageId: existing.id,
          texto: existing.body,
        });
      } catch (err) {
        logger.warn("waha.ingest: dedup nao reacelerou pipeline", {
          organization_id: session.organization_id,
          external_id: p.id,
          detail: err instanceof Error ? err.message : String(err),
        });
      }
    }
    return;
  }

  await markConversation(admin, session.organization_id, conversationId, "inbound", previewFromMessage(p), dataDoTimestamp(p.timestamp, now));

  await audit({
    action: "message.received",
    organizationId: session.organization_id,
    resourceType: "message",
    requestId,
    metadata: { conversation_id: conversationId, type: p.type, external_id: p.id },
  });

  await aplicarEfeitosPosEntrada(admin, {
    organizationId: session.organization_id,
    contactId,
    conversationId,
    messageId: insertedMessage?.id ?? null,
    channelSessionId: session.id,
    texto: text,
    nomeDoContato: notifyNameOf(p),
    requestId,
    origem: "waha_webhook",
  });

  if (insertedMessage?.id) {
    const inboundMessageId = insertedMessage.id;
    if (mediaUrlOf(p)) {
      admin
        .rpc("emit_event" as never, {
          p_event_type: "media.persist_requested",
          p_entity_kind: "message",
          p_entity_id: inboundMessageId,
          p_payload: { message_id: inboundMessageId, conversation_id: conversationId },
          p_metadata: { source: "waha_webhook", request_id: requestId },
          p_organization_id: session.organization_id,
        } as never)
        .then(({ error }) => {
          if (error) console.error("[waha.ingest] emit media.persist_requested failed", error.message);
        });
    }
  }
}

async function revogarComando(
  session: Session,
  chatId: string,
  messageId: string | undefined,
): Promise<void> {
  if (!messageId) return;
  const sessionName = session.waha_session_name;
  if (!sessionName) return;
  const client = getWahaClient();
  if (!client) return;
  try {
    await client.deleteMessage(sessionName, chatId, messageId);
  } catch (err) {
    logger.warn("[waha.ingest] não consegui revogar o comando do celular", {
      organization_id: session.organization_id,
      message_id: messageId,
      detail: err instanceof Error ? err.message.slice(0, 160) : "erro",
    });
  }
}

async function createLeadOfConversationByMobile(
  admin: Admin,
  session: Session,
  contactId: string,
  conversationId: string,
): Promise<void> {
  try {
    const { data: anyLead, error: errorOfHistory } = await admin
      .from("crm_leads")
      .select("id")
      .eq("organization_id", session.organization_id)
      .eq("contact_id", contactId)
      .limit(1)
      .maybeSingle();
    if (errorOfHistory) throw new Error(errorOfHistory.message);
    if (anyLead) {
      logger.info("waha.ingest: lead nao criado a partir do celular", {
        organization_id: session.organization_id,
        conversation_id: conversationId,
        contact_id: contactId,
        motivo: "contato_ja_tem_lead",
      });
      return;
    }

    const leadBirth = await garantirLeadDaConversa(admin, {
      organizationId: session.organization_id,
      contactId,
      conversationId,
      nomeDoContato: null,
      origem: ORIGEM_DO_WHATSAPP_OPERADOR,
    });
    logger.info(
      leadBirth.criado
        ? "waha.ingest: lead criado a partir do celular"
        : "waha.ingest: lead nao criado a partir do celular",
      {
        organization_id: session.organization_id,
        conversation_id: conversationId,
        contact_id: contactId,
        ...(leadBirth.criado
          ? {
              lead_id: leadBirth.leadId,
              pipeline_id: leadBirth.pipelineId,
              stage_id: leadBirth.stageId,
            }
          : { motivo: leadBirth.motivo }),
      },
    );
  } catch (err) {
    logger.error("waha.ingest: nascimento do lead pelo celular falhou (a mensagem entra assim mesmo)", {
      organization_id: session.organization_id,
      conversation_id: conversationId,
      contact_id: contactId,
      error: err instanceof Error ? err.message.slice(0, 120) : "unknown",
    });
  }
}

async function handleOutboundFromUserPhone(
  admin: Admin,
  session: Session,
  p: WahaPayload,
  requestId: string,
): Promise<void> {
  if (ehReacao(p)) return;
  const chatId = p.to ?? chatIdFromWaMessageId(p.id ?? "") ?? p.from ?? "";
  const parsed = parseChatId(chatId);
  const group = groupOfSending(p, chatId);
  if (!p.id) return;
  if (!p.body && !localizacaoDoPayload(p) && !mediaUrlOf(p) && !p.hasMedia) return;
  if (!group && !isAddressable(parsed)) {
    await notifyChatNotRecognized(admin, session.organization_id, session.id, chatId, "outbound");
    return;
  }

  if (!group && (await ehNumeroInternoDeAviso(admin, session.organization_id, identidadeDoRemetente(p, parsed)))) {
    await registrarMensagemIgnorada(admin, session.organization_id, {
      direction: "outbound",
      sessionId: session.id,
    });
    return;
  }

  const bare = externalIdDeSaida(p);
  const idCandidates = bare === p.id ? [p.id] : [p.id, bare];
  const { data: alreadyRegistered } = await admin
    .from("messages")
    .select("id")
    .eq("organization_id", session.organization_id)
    .in("external_id", idCandidates)
    .limit(1)
    .maybeSingle();
  if (alreadyRegistered) return;

  if (group) {
    await ingestMessageOfGroup(admin, session, p, group, "outbound");
    return;
  }

  const contactId = await upsertContact(
    admin,
    session.organization_id,
    parsed,
    chatId,
    null,
    telefoneAlternativoDe(p),
  );
  if (!contactId) return;
  const conversationId = await upsertConversation(admin, session.organization_id, contactId, session.id);
  if (!conversationId) return;

  const citationLocal = citationOfPayload(p);
  const quotedIdLocal = citationLocal
    ? await resolveMessageQuoted(admin, session.organization_id, conversationId, citationLocal.id, chatId)
    : null;

  const command = lerComandoDeControle(bodyOf(p));

  const now = new Date().toISOString();
  const nameOfFileLocal = mediaFilenameOf(p);
  const { data: insertedOutbound, error: insertErr } = await admin
    .from("messages")
    .insert({
      organization_id: session.organization_id,
      conversation_id: conversationId,
      channel_session_id: session.id,
      contact_id: contactId,
      external_id: bare,
      type: resolveMessageType(p),
      direction: "outbound",
      status: "sent",
      ack: p.ack ?? null,
      body: bodyOf(p),
      media_url: mediaUrlOf(p),
      media_mime: mediaMimeOf(p),
      sent_via: "external_device",
      sent_at: dataDoTimestamp(p.timestamp, now),
      reply_to_message_id: quotedIdLocal,
      metadata: {
        raw_type: p.type,
        fromMe: true,
        ...(localizacaoDoPayload(p) ? { location: localizacaoDoPayload(p) } : {}),
        ...(citationLocal?.texto && !quotedIdLocal ? { reply_to_body: citationLocal.texto } : {}),
        ...(nameOfFileLocal ? { media_filename: nameOfFileLocal } : {}),
      },
    })
    .select("id")
    .maybeSingle();
  if (insertErr && insertErr.code !== "23505") {
    lancarFalhaDeIngestao("messages.insert outbound", insertErr);
  }
  if (insertErr?.code === "23505") {
    logger.info("waha.ingest: outbound ja ingerido, dedup por external_id", {
      organization_id: session.organization_id,
      external_id: bare,
      direcao: "outbound",
    });
    return;
  }

  if (insertedOutbound?.id) {
    const { data: ours } = await admin
      .from("messages")
      .select("id")
      .eq("organization_id", session.organization_id)
      .in("external_id", idCandidates)
      .neq("sent_via", "external_device")
      .neq("id", insertedOutbound.id)
      .limit(1)
      .maybeSingle();
    if (ours) {
      await admin
        .from("messages")
        .delete()
        .eq("organization_id", session.organization_id)
        .eq("id", insertedOutbound.id);
      logger.info("waha.ingest: eco reconhecido depois do insert (corrida com o envio)", {
        organization_id: session.organization_id,
        external_id: p.id,
      });
      return;
    }
  }

  await markConversation(admin, session.organization_id, conversationId, "outbound", previewFromMessage(p), now);

  const ehEco = await ehEcoDeEnvioNosso(admin, session.organization_id, conversationId, p);
  let commandApplied: typeof command = null;
  if (!ehEco) {
    let revoke = true;
    const accepts = await agenteAceitaComandoDeCelular(admin, session.organization_id, conversationId);
    commandApplied = accepts ? command : null;
    if (commandApplied === "off") {
      await pausarIaDuravelmente(admin, {
        organizationId: session.organization_id,
        conversationId,
        canal: "waha",
        motivo: MOTIVO_COMANDO_OFF,
        avisar: notifyPauseNotStored,
      });
    } else if (commandApplied === "on") {
      const returning = await devolverAtendimentoAoAgente(
        {
          supabase: admin,
          organizationId: session.organization_id,
          actor: { type: "webhook_source", id: session.id },
          requestId,
        },
        { conversationId },
      );
      if (!returning.ok) {
        revoke = false;
        logger.warn("waha.ingest: #on do celular nao devolveu o atendimento ao agente", {
          organization_id: session.organization_id,
          conversation_id: conversationId,
          erro: returning.erro,
          detalhe: returning.detalhe,
        });
      }
    } else {
      await pausarIaPorAtendimentoManual(admin, {
        organizationId: session.organization_id,
        conversationId,
        canal: "waha",
        duravel: accepts,
        avisar: notifyPauseNotStored,
      });
    }
    if (commandApplied && revoke) await revogarComando(session, chatId, p.id);
  }

  if (!ehEco) {
    await createLeadOfConversationByMobile(admin, session, contactId, conversationId);
  }

  await audit({
    action: "message.sent",
    organizationId: session.organization_id,
    resourceType: "message",
    requestId,
    metadata: {
      conversation_id: conversationId,
      type: p.type,
      external_id: p.id,
      from_user_phone: true,
      ...(commandApplied ? { control_command: commandApplied } : {}),
    },
  });

  if (insertedOutbound?.id && mediaUrlOf(p)) {
    admin
      .rpc("emit_event" as never, {
        p_event_type: "media.persist_requested",
        p_entity_kind: "message",
        p_entity_id: insertedOutbound.id,
        p_payload: { message_id: insertedOutbound.id, conversation_id: conversationId },
        p_metadata: { source: "waha_webhook", request_id: requestId },
        p_organization_id: session.organization_id,
      } as never)
      .then(({ error }) => {
        if (error) console.error("[waha.ingest] emit media.persist_requested failed", error.message);
      });
  }
}

async function handleAck(admin: Admin, session: Session, p: WahaPayload): Promise<void> {
  if (!p.id) return;
  const ack = p.ack ?? 0;
  const now = new Date().toISOString();

  const bare = bareWaMessageId(p.id);
  const candidates = bare === p.id ? [p.id] : [p.id, bare];

  if (ack < 0) {
    await markAckOfError(admin, session, candidates, now);
    return;
  }

  const status = ackToStatus(ack);
  if (status === null) return;

  const before =
    status === "read" ? ["sending", "sent", "delivered", "failed"]
    : status === "delivered" ? ["sending", "sent", "failed"]
    : ["sending"];
  const { error } = await admin
    .from("messages")
    .update({ ack, status })
    .eq("organization_id", session.organization_id)
    .in("external_id", candidates)
    .in("status", before);
  if (error) {
    logger.warn("waha.ingest: aviso de entrega não gravado", { detail: error.message });
  }

  if (ack >= 2) await timestampOneTurn(admin, session, candidates, "delivered_at", now);
  if (ack >= 3) await timestampOneTurn(admin, session, candidates, "read_at", now);
}

async function timestampOneTurn(
  admin: Admin,
  session: Session,
  candidates: string[],
  column: "delivered_at" | "read_at",
  when: string,
): Promise<void> {
  const { error } = await admin
    .from("messages")
    .update({ [column]: when })
    .eq("organization_id", session.organization_id)
    .in("external_id", candidates)
    .neq("status", "failed")
    .is(column, null);
  if (error) {
    logger.warn("waha.ingest: hora do aviso não gravada", { detail: error.message, coluna: column });
  }
}

async function markAckOfError(
  admin: Admin,
  session: Session,
  candidates: string[],
  now: string,
): Promise<void> {
  const phrase = fraseDaFalhaDeCanal("ack_error");
  const { data, error } = await admin
    .from("messages")
    .update({
      ack: -1,
      status: "failed",
      error_code: "ack_error",
      error_message: phrase,
      updated_at: now,
    })
    .eq("organization_id", session.organization_id)
    .in("external_id", candidates)
    .in("status", ["sending", "sent"])
    .select("id, conversation_id, contact_id, sent_via, contacts:contact_id(phone_number)");
  if (error) {
    logger.warn("waha.ingest: aviso de erro não gravado", { detail: error.message });
    return;
  }
  const rows = (data ?? []) as unknown as Array<{
    id: string;
    conversation_id: string | null;
    contact_id: string | null;
    sent_via: string | null;
    contacts: EmbedDoContato;
  }>;
  for (const rowLocal of rows) {
    await emitirFalhaDeEntrega(admin, {
      organizationId: session.organization_id,
      source: "waha-ack-webhook",
      falha: {
        message_id: rowLocal.id,
        conversation_id: rowLocal.conversation_id,
        contact_id: rowLocal.contact_id,
        contact: telefoneDoEmbed(rowLocal.contacts),
        sent_via: rowLocal.sent_via,
        erro: { codigo: "ack_error", titulo: phrase },
      },
    });
  }
}

async function warmingFinished(admin: Admin, session: Session): Promise<boolean> {
  const { data, error } = await admin
    .from("channel_knobs")
    .select("number_activated_at, warmup_daily_caps")
    .eq("organization_id", session.organization_id)
    .eq("channel_session_id", session.id)
    .maybeSingle();
  if (error) {
    logger.warn("waha.ingest: não li os knobs para concluir o aquecimento", {
      detail: error.message,
    });
    return false;
  }
  return numeroJaAquecido(data);
}

interface SessionStatusRow extends Session {
  is_warmup_complete: boolean | null;
  warmup_started_at: string | null;
}

async function handleSessionStatus(
  admin: Admin,
  session: SessionStatusRow,
  p: WahaPayload,
): Promise<void> {
  const status = (p.status ?? "").toUpperCase() || null;
  if (!status) return;
  const allowed = new Set(["STARTING", "SCAN_QR_CODE", "WORKING", "STOPPED", "FAILED"]);
  if (!allowed.has(status)) return;
  const now = new Date().toISOString();

  const { data: rowLocal2, error: errorOfRead } = await admin
    .from("channel_sessions")
    .select("display_name, phone_number")
    .eq("organization_id", session.organization_id)
    .eq("id", session.id)
    .maybeSingle();
  const number =
    errorOfRead || !rowLocal2 || !("phone_number" in rowLocal2)
      ? undefined
      : (rowLocal2.phone_number as string | null);
  const nickname =
    (rowLocal2?.display_name as string | null | undefined) ??
    (rowLocal2?.phone_number as string | null | undefined) ??
    "no name";

  if (number === null && status === "FAILED") {
    const outcome = await descartarSessaoQueNuncaPareou(admin, {
      id: session.id,
      organization_id: session.organization_id,
      status,
      phone_number: number,
    });
    if (outcome === "arquivada") {
      logger.info("waha.ingest: sessão que nunca pareou foi arquivada ao expirar", {
        channel_session_id: session.id,
        organization_id: session.organization_id,
        status,
      });
      return;
    }
  }

  const update: Record<string, unknown> = { status, last_status_change_at: now };
  if (status === "WORKING" && !session.is_warmup_complete) {
    if (!session.warmup_started_at) {
      update.warmup_started_at = now;
    }
    if (await warmingFinished(admin, session)) update.warmup_completed_at = now;
  }
  const updateLocal = admin.from("channel_sessions").update(update)
    .eq("organization_id", session.organization_id).eq("id", session.id);
  if (number === null && status === "FAILED") {
    const { data: updatedItems, error } = await updateLocal
      .is("phone_number", null).is("archived_at", null).neq("status", "WORKING").select("id");
    if (error || !updatedItems || updatedItems.length !== 1) return;
  } else {
    await updateLocal;
  }

  await sincronizarSaudeDaConexao(
    admin,
    { id: session.id, organization_id: session.organization_id, status, phone_number: number },
    { reachable: true, status, detail: null },
    nickname,
  );
}

function shapesOfMessageOriginal(
  idOfEvent: string,
  chat: string,
  fromMe: boolean | null | undefined,
): string[] {
  const bare = bareWaMessageId(idOfEvent);
  const prefix = fromMe ? "true" : "false";
  const compound = chat ? `${prefix}_${chat}_${bare}` : null;
  return [
    ...new Set([idOfEvent, bare, ...(compound ? [compound] : [])].filter((f) => f.length > 0)),
  ];
}

async function handleMessageEdited(
  admin: Admin,
  session: Session,
  p: WahaPayload,
): Promise<void> {
  if (!p.editedMessageId) return;
  const bodyLocal2 = typeof p.body === "string" ? p.body : null;
  if (bodyLocal2 === null) return;

  await admin
    .from("messages")
    .update({ body: bodyLocal2, edited_at: new Date().toISOString() })
    .eq("organization_id", session.organization_id)
    .in("external_id", shapesOfMessageOriginal(p.editedMessageId, p.from ?? "", p.fromMe));
}

async function handleMessageRevoked(
  admin: Admin,
  session: Session,
  p: WahaPayload,
  requestId: string,
): Promise<void> {
  if (!p.revokedMessageId) return;

  const afterLocal =
    (p as { after?: { from?: unknown; fromMe?: unknown; id?: unknown } | null }).after ?? null;
  const chat =
    (typeof p.from === "string" && p.from) ||
    (typeof afterLocal?.from === "string" ? afterLocal.from : "") ||
    (typeof afterLocal?.id === "string" ? (chatIdFromWaMessageId(afterLocal.id) ?? "") : "");
  const fromMe =
    typeof p.fromMe === "boolean"
      ? p.fromMe
      : typeof afterLocal?.fromMe === "boolean"
        ? afterLocal.fromMe
        : undefined;

  const { data: deleted, error: errorOfTimestamp } = await admin
    .from("messages")
    .update({ revoked_at: new Date().toISOString() })
    .eq("organization_id", session.organization_id)
    .in("external_id", shapesOfMessageOriginal(p.revokedMessageId, chat, fromMe))
    .is("revoked_at", null)
    .select("id, conversation_id, direction, external_id, sent_at");
  if (errorOfTimestamp) {
    logger.warn("[waha] message.revoked não carimbou a linha", {
      request_id: requestId,
      error: errorOfTimestamp.message,
    });
    return;
  }
  for (const rowLocal3 of deleted ?? []) {
    await audit({
      action: "message.revoked_in_channel",
      organizationId: session.organization_id,
      resourceType: "message",
      resourceId: rowLocal3.id,
      requestId,
      metadata: {
        conversation_id: rowLocal3.conversation_id,
        direction: rowLocal3.direction,
        external_id: rowLocal3.external_id,
        conteudo_preservado: true,
      },
    });

    if (rowLocal3.direction === "inbound") {
      const { error: errorOfPreview } = await admin
        .from("conversations")
        .update({ last_message_preview: PREVIA_DA_APAGADA_PELO_CONTATO })
        .eq("id", rowLocal3.conversation_id)
        .eq("organization_id", session.organization_id)
        .lte("last_message_at", rowLocal3.sent_at);
      if (errorOfPreview) {
        logger.warn("[waha] a prévia da conversa não acompanhou o apagamento", {
          request_id: requestId,
          conversation_id: rowLocal3.conversation_id,
          error: errorOfPreview.message,
        });
      }
    }
  }
}

function authorOfReaction(p: WahaPayload): string | null {
  if (p.fromMe === true) return "me";
  return firstText(p.participant, p.from);
}

async function handleReaction(admin: Admin, session: Session, p: WahaPayload): Promise<void> {
  const core = objectSimple(p.reaction);
  const targetId = textNotEmpty(core?.messageId);
  const externalId = textNotEmpty(p.id);
  const authorLocal2 = authorOfReaction(p);
  if (!externalId || !targetId || !authorLocal2) {
    logger.warn("waha.ingest: reação sem id de alvo ou sem autor — descartada", {
      organization_id: session.organization_id,
      external_id: externalId,
      alvo: targetId,
    });
    return;
  }

  const chat = p.to ?? chatIdFromWaMessageId(externalId) ?? p.from ?? "";
  const tail = bareWaMessageId(targetId);
  const outcomeLocal = await gravarReacaoDeMensagem(admin as unknown as SupabaseClient, {
    organizationId: session.organization_id,
    channelSessionId: session.id,
    externalId,
    alvoExternalId: targetId,
    candidatosDoAlvo: wahaEchoExternalIds(targetId, chat),
    sufixoDoAlvo: tail.length >= 16 ? `_${tail}` : null,
    emoji: typeof core?.text === "string" ? core.text.trim() : null,
    author: authorLocal2,
    direction: p.fromMe === true ? "outbound" : "inbound",
    sentAt: dataDoTimestamp(p.timestamp, new Date().toISOString()),
    sentVia: "external_device",
    canal: "waha",
  });

  if (outcomeLocal.status === "falha") {
    lancarFalhaDeIngestao("messages.insert reaction", {
      code: outcomeLocal.codigo ?? undefined,
      message: outcomeLocal.motivo,
    });
  }
}

/**
 * Roteador único de eventos WAHA. Os dois route handlers convergem aqui após
 * resolver a sessão e validar HMAC.
 */
export async function dispatchWahaEvent(
  admin: Admin,
  session: SessionStatusRow,
  envelope: WahaEnvelope,
  requestId: string,
): Promise<void> {
  const eventType = envelope.event ?? "unknown";
  const payload: WahaPayload = envelope.payload ?? {};

  if (eventType === "message" || eventType === "message.any") {
    if (payload.fromMe) {
      await handleOutboundFromUserPhone(admin, session, payload, requestId);
    } else {
      await handleInbound(admin, session, payload, requestId);
    }
  } else if (eventType === "message.ack") {
    await handleAck(admin, session, payload);
  } else if (eventType === "message.edited") {
    await handleMessageEdited(admin, session, payload);
  } else if (eventType === "message.revoked") {
    await handleMessageRevoked(admin, session, payload, requestId);
  } else if (eventType === "message.reaction") {
    await handleReaction(admin, session, payload);
  } else if (eventType === "session.status" || eventType === "state.change") {
    await handleSessionStatus(admin, session, payload);
  }
}
