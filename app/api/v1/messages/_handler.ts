import { assertProspectingDelivery } from "@/lib/prospecting/guard";
import { assertAgentOperationSupabase, mesmaOperacao } from "@/lib/ai/agents/operation";
import {
  assertApprovedReplySupabase,
  recordApprovedReplyReceiptSupabase,
  ApprovedReplyReceiptPersistenceError,
  prepareApprovedReplySupabase,
} from "@/lib/ai/replies/delivery";
import { assertMeetingDeliverySupabase } from "@/lib/agenda/meet-delivery";
import { CalendarDeferredError } from "@/lib/agenda/protecao-followup";
import { CalendarSkipError, MOTIVO_DO_PULO } from "@/lib/agenda/escolha-no-envio";
import { assertCalendarEffectSupabase, guardCalendarEffect } from "@/lib/agenda/efeito";
import { CHAVE_DO_PULO, retratoDoPulo } from "@/lib/inbox/pulo-da-agenda";
import { hasSameBoundary, StaleServiceBoundaryError } from "@/lib/atendimento/fronteira";
import { assertServiceBoundarySupabase } from "@/lib/atendimento/origem";
import {
  currentExecutionAgentOperation,
  currentExecutionBoundary,
  guardServiceEffect,
} from "@/lib/atendimento/fronteira-server";
import { logger } from "@/lib/logger";
/** Core handlers for messages (list + send). */
import type { SupabaseClient } from "@supabase/supabase-js";

import { ApiError } from "@/lib/api/types";
import { decidirPreGoLiveDoCanalViaSupabase } from "@/lib/ai/elegibilidade/consulta-pre-go-live";
import type { Actor, HandlerCtx } from "@/lib/api/handlers/types";
import { audit, isServiceRoleConfigured } from "@/lib/audit";
import { traduzir } from "@/lib/i18n/dicionario";
import { assertOrgOperante } from "@/lib/organizacao/operante";
import {
  CHANNEL_SESSION_REF_COLUMNS,
  DEFAULT_CHANNEL_PROVIDER,
  getAdapter,
  resolveSessionRef,
  type ChannelSessionRef,
} from "@/lib/channels";
import { ARCHIVED_AT, queryTolerantToMissingArchived } from "@/lib/channels/archived";
import { canalDesativado } from "@/lib/channels/desativado";
import { botoesDaDefinicao } from "@/lib/channels/botoes-da-definicao";
import { conferirDefinicao } from "@/lib/channels/conferir-definicao";
import { CHAVE_DOS_BOTOES_DO_MODELO } from "@/lib/messaging/botoes-do-modelo";
import { estadoDaJanela } from "@/lib/channels/janela";
import {
  CHAVE_DO_NOME_NA_METADATA,
  nomeDeArquivoLimpo,
  nomeDoAnexoParaEnviar,
} from "@/lib/messaging/media/nome-de-arquivo";
import { isMediaPathOwnedBy } from "@/lib/messaging/media/upload-validation";
import { assertUrlDeMidiaSegura } from "@/lib/messaging/media/url-de-midia-externa";
import {
  nomeDeArquivoSeguro,
  nomeDoDocumentoParaEnvio,
} from "@/lib/messaging/media/nome-para-envio";
import { semChavesDaDerivacao } from "@/lib/messaging/media/leitura-adiada";
import {
  buildVcard,
  normalizePhoneForDisplay,
  parseDialablePhone,
  phoneToWhatsappId,
} from "@/lib/messaging/contact-card";
import type { ListMessagesQuery, SendMessageInput } from "@/lib/schemas";
import { sendTemplateForSession } from "@/lib/channels/meta/send-template-for-session";
import {
  CODIGO_NUMERO_DE_OUTRO,
  conversaQueContinua,
  MENSAGEM_DO_NUMERO,
  mensagemDaContinua,
  quadroDoNumero,
  vereditoDoNumero,
} from "@/lib/channels/numero-do-atendente";
import { emitirFalhaDeEntrega } from "@/lib/messaging/falha-de-entrega";
import { previaDaMensagem } from "@/lib/messaging/previa-da-mensagem";
import { mascararTextoRetido, perfisDoTextoRetido } from "@/lib/messaging/texto-retido";
import { pedirReenvioDoDesacelerado, reenvioDesaceleradoAtende } from "@/lib/messaging/reenvio-desacelerado";
import { esperaPedidaPeloCanal } from "@/lib/channels/erro-da-plataforma";
import { aplicarAssinatura, configAssinatura, linhaDeAssinatura } from "@/lib/messaging/assinatura";
import { nomeDoAgenteDeIA } from "@/lib/messaging/nome-do-agente-de-ia";
import { nomeDoContato } from "@/lib/contacts/rotulo-do-contato";
import { nomesDosAtendentes } from "@/lib/users/nome-do-atendente";
import { createAdminClient } from "@/lib/supabase/admin";
import { enderecoDaUltimaRecebida } from "@/lib/channels/endereco-da-ultima-recebida";
import type { Message } from "@/lib/types/messaging";

type SB = SupabaseClient;

/**
 * Removes the row the WEBHOOK created for the message THIS send just
 * sent — the "echo of our own send".
 */
async function removeOwnSendEcho(
  supabase: SB,
  organizationId: string,
  conversationId: string,
  myRowId: string,
  externalId: string | null,
  candidates: string[],
): Promise<void> {
  if (!externalId || candidates.length === 0) return;

  // INTENTIONALLY SHIELDED. This call runs inside the send's `try`, and the
  // message HAS ALREADY LEFT by the time we get here:
  try {
    const { error } = await supabase
      .from("messages")
      .delete()
      .eq("organization_id", organizationId)
      .eq("conversation_id", conversationId)
      .eq("sent_via", "external_device")
      .in("external_id", candidates)
      // ⚠️ SECOND LAYER, NO POSSIBLE COVERAGE — written because I measured it: changing
      // this `neq` to one that never matches leaves the suite GREEN. The
      // `sent_via` filter above already excludes this send's row (born as `user`, `ai`,
      // `automation` or `system`, never `external_device`), so no test
      // reaches this clause.
      // Kept because the outcome it prevents is the worst this function could
      // produce: deleting the very message that was just delivered. Whoever
      // changes the filter above won't be warned by any test.
      .neq("id", myRowId);
    if (error)
      console.error("[messages.send] não consegui remover o eco do próprio envio", error.message);

    // KNOWN LIMIT of `wahaEchoExternalIds` (@lid × @c.us): the composite we
    // build uses the send's chat, and NOWEB may echo in the other format …
    const bare = externalId.slice(externalId.lastIndexOf("_") + 1);
    if (bare.length >= 16 && candidates.some((c) => c.startsWith("true_"))) {
      const { error: suffixError } = await supabase
        .from("messages")
        .delete()
        .eq("organization_id", organizationId)
        .eq("conversation_id", conversationId)
        .eq("sent_via", "external_device")
        .like("external_id", `%\\_${bare}`)
        .neq("id", myRowId);
      if (suffixError)
        console.error("[messages.send] não consegui remover o eco por sufixo", suffixError.message);
    }
  } catch (err) {
    console.error(
      "[messages.send] a remoção do eco lançou",
      err instanceof Error ? err.message : err,
    );
  }
}

/** Which row this is, in the vocabulary of `messages.sent_via`. */
export function origemDaMensagem(actor: Actor): "user" | "ai" | "automation" | "system" {
  if (actor.type === "user") return "user";
  // A SERVER TOKEN is an integration, not AI (#866): the sender is a system from
  // outside, and calling it "AI" inflated the agent count on the dashboard and put the …
  if (actor.type === "api_token") return "system";
  // The rule fires, but doesn't always WRITE. The "Message written by AI" action
  // sends text from a published agent with this same actor, and the #652 decision …
  if (actor.type === "webhook_source") {
    // Both return values are LITERALS on purpose: `rotulo-de-origem-tem-emissor`
    // reads this function's body and counts every returned literal as a sender, so …
    if (actor.textoEscritoPelaIA) return "ai";
    return "automation";
  }
  return "ai";
}

const MSG_COLS =
  "id, organization_id, conversation_id, channel_session_id, contact_id, external_id, type, direction, status, ack, error_code, error_message, body, media_url, media_mime, media_size_bytes, media_storage_path, media_derived_text, media_derived_status, sent_via, sent_by_user_id, sent_on_behalf_of_user_id, sent_at, delivered_at, read_at, metadata, edited_at, revoked_at, reply_to_message_id, created_at, template_name, template_language, updated_at";

/**
 * `Actor.type` → the vocabulary of `messages.sent_via` (the column CHECK:
 * 'crm', 'external_device', 'automation', 'ai', 'user', 'system').
 */
function actorAuditPayload(actor: Actor): {
  actorUserId: string | null;
  metadataActor: Record<string, unknown>;
} {
  if (actor.type === "user") {
    return { actorUserId: actor.id, metadataActor: { actor_type: "user" } };
  }
  return {
    actorUserId: null,
    metadataActor: {
      actor_type: actor.type,
      actor_id: actor.id,
      ...(actor.type === "ai_agent" && actor.api_token_id
        ? { actor_api_token_id: actor.api_token_id }
        : {}),
    },
  };
}

/**
 * The `api_tokens.id` of whoever sent, for the `actor_api_token_id` column of the
 * audit.
 */
function apiTokenIdDoActor(actor: Actor): string | undefined {
  if (actor.type === "api_token") return actor.id;
  if (actor.type === "ai_agent") return actor.api_token_id;
  return undefined;
}

// list

interface MsgCursorPayload {
  sent_at: string;
  id: string;
  /**
   * The tie-breaker in the middle (see the order in `listMessagesHandler`). Optional because
   * a cursor issued before it — in a tab open during the update — won't …
   */
  created_at?: string;
}

function encodeMsgCursor(p: MsgCursorPayload): string {
  return Buffer.from(JSON.stringify(p), "utf8").toString("base64url");
}
/** Cursor values are interpolated into PostgREST's `.or()`. */
const UUID_DO_CURSOR = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const INSTANTE_DO_CURSOR = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}:\d{2})$/;

function decodeMsgCursor(raw: string): MsgCursorPayload | null {
  try {
    const parsed = JSON.parse(Buffer.from(raw, "base64url").toString("utf8")) as MsgCursorPayload;
    if (typeof parsed.id !== "string" || typeof parsed.sent_at !== "string") return null;
    if (parsed.created_at !== undefined && typeof parsed.created_at !== "string") return null;
    if (!UUID_DO_CURSOR.test(parsed.id) || !INSTANTE_DO_CURSOR.test(parsed.sent_at)) return null;
    if (parsed.created_at !== undefined && !INSTANTE_DO_CURSOR.test(parsed.created_at)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export interface ListMessagesResult {
  messages: Message[];
  cursor: string | null;
  has_more: boolean;
}

export async function listMessagesHandler(
  supabase: SB,
  ctx: HandlerCtx,
  conversationId: string,
  q: ListMessagesQuery,
): Promise<ListMessagesResult> {
  // Personal contacts aren't reachable through history either (spec 21, step 7):
  const { data: donas } = await supabase
    .from("conversations")
    .select("contact_id")
    .eq("id", conversationId)
    .eq("organization_id", ctx.organization_id)
    .limit(1);
  const contactId = ((donas ?? []) as Array<{ contact_id?: string | null }>)[0]?.contact_id ?? null;
  let isPersonal = false;
  if (contactId) {
    const { data: contact } = await supabase
      .from("contacts")
      .select("is_personal")
      .eq("id", contactId)
      .eq("organization_id", ctx.organization_id)
      .limit(1);
    isPersonal = ((contact ?? []) as Array<{ is_personal?: boolean }>)[0]?.is_personal === true;
  }
  if (isPersonal) {
    throw new ApiError(
      404,
      "not_found",
      undefined,
      ctx.requestId,
      traduzir("Conversation not found.", ctx.idioma ?? "en"),
    );
  }

  // THE QUERY GOES NEWEST TO OLDEST — intentionally.
  let query = supabase
    .from("messages")
    .select(MSG_COLS)
    .eq("conversation_id", conversationId)
    .eq("organization_id", ctx.organization_id)
    .order("sent_at", { ascending: false })
    // BREAK TIES BY ARRIVAL, not by id.
    //
    // `sent_at` comes from the channel at SECOND precision (Meta's official API sends
    // `timestamp` in seconds). Someone sending 3 photos at once creates 3 messages with the
    // same `sent_at`, and `id` is a random `uuid_generate_v4()`. Breaking ties by
    // it put the photos in random order: measured on a real installation on
    // 11/09/2026, Photo 1-2-3 and PDF 1-2-3 appeared as 3-2-1. `created_at` is the
    // instant (with microseconds) when each was saved, in the order the channel
    // delivered them. `id` comes last, just to make the order total.
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(q.limit + 1);

  if (q.cursor) {
    const c = decodeMsgCursor(q.cursor);
    if (!c) {
      throw new ApiError(
        400,
        "invalid_cursor",
        undefined,
        ctx.requestId,
        traduzir("Invalid cursor.", ctx.idioma ?? "en"),
      );
    }
    query = query.or(
      c.created_at
        ? `sent_at.lt.${c.sent_at},` +
            `and(sent_at.eq.${c.sent_at},created_at.lt.${c.created_at}),` +
            `and(sent_at.eq.${c.sent_at},created_at.eq.${c.created_at},id.lt.${c.id})`
        : // A cursor before the arrival tie-breaker follows the old criterion.
          `sent_at.lt.${c.sent_at},and(sent_at.eq.${c.sent_at},id.lt.${c.id})`,
    );
  }

  const { data, error } = await query;
  if (error) {
    throw new ApiError(500, "internal_error", undefined, ctx.requestId, error.message);
  }

  const rows = (data ?? []) as unknown as Message[];
  const hasMore = rows.length > q.limit;
  const page = hasMore ? rows.slice(0, q.limit) : rows;

  // In descending order, the page's LAST row is its oldest — that's where the
  // cursor comes from, because the next page is earlier in time.
  const oldest = page[page.length - 1];
  const cursor =
    hasMore && oldest
      ? encodeMsgCursor({ sent_at: oldest.sent_at, created_at: oldest.created_at, id: oldest.id })
      : null;

  // The RESPONSE remains chronological (oldest → newest), as before: the consumer
  // renders top to bottom without changing anything.
  let gateEnabled = false;
  if (page.some((m) => m.direction === "inbound" && m.revoked_at != null)) {
    const { data: orgs } = await supabase
      .from("organizations")
      .select("settings")
      .eq("id", ctx.organization_id)
      .limit(1);
    const settings = ((orgs ?? []) as Array<{ settings?: unknown }>)[0]?.settings ?? null;
    gateEnabled = perfisDoTextoRetido(settings).length > 0;
  }
  return {
    messages: page.map((m) => mascararTextoRetido(m, gateEnabled)).reverse(),
    cursor,
    has_more: hasMore,
  };
}

// send

export function previewFrom(input: {
  body?: string;
  media_url?: string;
  media_storage_path?: string;
  type?: string;
}): string {
  if (!input.body && !input.media_url && !input.media_storage_path) return "";
  return previaDaMensagem(input.body ?? null, input.type ?? "media");
}

/**
 * An attendant replied manually → AI stays quiet in this conversation for a short window,
 * renewed with each human message (sliding window).
 */
const HUMAN_REPLY_SILENCE_MS = 5 * 60 * 1000;

/**
 * Postgres 'infinity' (permanent handoff — regex/tool/orchestrator) comes from PostgREST
 * as the literal text "infinity", which `new Date(...)` can't parse.
 */
function extendBotSilence(current: string | null, now: string): string | undefined {
  if (current === "infinity") return undefined;
  const candidate = new Date(new Date(now).getTime() + HUMAN_REPLY_SILENCE_MS);
  if (current && new Date(current) >= candidate) return undefined;
  return candidate.toISOString();
}

export async function sendMessageHandler(
  supabase: SB,
  ctx: HandlerCtx,
  input: SendMessageInput,
): Promise<Message> {
  // A stopped organization (suspended, redacted, archived) sends nothing.
  await assertOrgOperante(supabase, ctx.organization_id);
  if (ctx.prospectingDelivery) await assertProspectingDelivery(supabase, ctx.prospectingDelivery);
  if (ctx.meetingDelivery) await assertMeetingDeliverySupabase(supabase, ctx.meetingDelivery);
  if (ctx.approvedReply) await assertApprovedReplySupabase(supabase, ctx.approvedReply);
  if (ctx.agentOperation) await assertAgentOperationSupabase(supabase, ctx.agentOperation);
  if (ctx.proactiveContext) await assertCalendarEffectSupabase(supabase, ctx.proactiveContext);
  await guardCalendarEffect();
  ctx = { ...ctx, serviceBoundary: ctx.serviceBoundary ?? currentExecutionBoundary() };
  if (ctx.serviceBoundary) {
    if (
      ctx.serviceBoundary.organization_id !== ctx.organization_id ||
      ctx.serviceBoundary.conversation_id !== input.conversation_id
    )
      throw new StaleServiceBoundaryError();
    await assertServiceBoundarySupabase(supabase, ctx.serviceBoundary);
  }
  // `archived_at` goes through the tolerant helper because this is THE outbound path for the
  // entire system (UI, automation, MCP and the agent all go through here):
  const convSelect = (includeArchived: boolean) =>
    `id, organization_id, contact_id, channel_session_id, is_group, group_chat_id, bot_silenced_until, provider_conversation_id, last_inbound_at, contacts:contact_id(phone_number, wa_identity, wa_lid, is_blocked, is_personal), channel_sessions:channel_session_id(${CHANNEL_SESSION_REF_COLUMNS}, status, metadata${includeArchived ? `, ${ARCHIVED_AT}` : ""})`;
  // Filtering by `organization_id` is NOT redundant with RLS — it's the only
  // protection half the callers have.
  const { data: conv, error: convErr } = await queryTolerantToMissingArchived(
    () =>
      supabase
        .from("conversations")
        .select(convSelect(true))
        .eq("id", input.conversation_id)
        .eq("organization_id", ctx.organization_id)
        .maybeSingle(),
    () =>
      supabase
        .from("conversations")
        .select(convSelect(false))
        .eq("id", input.conversation_id)
        .eq("organization_id", ctx.organization_id)
        .maybeSingle(),
  );

  if (convErr) {
    throw new ApiError(500, "internal_error", undefined, ctx.requestId, convErr.message);
  }
  if (!conv) {
    throw new ApiError(
      404,
      "not_found",
      undefined,
      ctx.requestId,
      traduzir("Conversation not found.", ctx.idioma ?? "en"),
    );
  }

  type Joined = {
    id: string;
    organization_id: string;
    contact_id: string;
    channel_session_id: string;
    is_group: boolean;
    group_chat_id: string | null;
    bot_silenced_until: string | null;
    /** Provider thread, when it addresses messages by its own thread (migration 0132). */
    provider_conversation_id: string | null;
    /**
     * When the customer's last message arrived. This is the wait rule for the Queue
     * (issue #990):
     */
    last_inbound_at: string | null;
    contacts: {
      phone_number: string | null;
      wa_identity: string | null;
      wa_lid: string | null;
      is_blocked: boolean;
      /** Spec 21: personal contacts receive nothing by any path — the veto is at the same point as the block. */
      is_personal: boolean;
    } | null;
    channel_sessions: (ChannelSessionRef & { status: string; metadata?: Record<string, unknown> | null; archived_at?: string | null }) | null;
  };
  const c = conv as unknown as Joined;

  if (c.contacts?.is_blocked) {
    throw new ApiError(
      403,
      "forbidden",
      undefined,
      ctx.requestId,
      traduzir("Contact blocked support.", ctx.idioma ?? "en"),
    );
  }

  // Personal contact (spec 21, step 11 — criterion 7): EVERYTHING refused, manual or
  // automatic, at the same point as the block — no manager exception (the spec …
  if (c.contacts?.is_personal === true) {
    throw new ApiError(
      403,
      "forbidden",
      undefined,
      ctx.requestId,
      traduzir("Contact marked as personal.", ctx.idioma ?? "en"),
    );
  }

  // The send goes through the CONVERSATION session (`c.channel_session_id`), and that session is
  // one PERSON's phone number.
  if (ctx.actor.type === "user") {
    const numero = await quadroDoNumero(supabase, {
      organizationId: ctx.organization_id,
      channelSessionId: c.channel_session_id ?? null,
      provider: c.channel_sessions?.provider ?? null,
      userId: ctx.actor.id,
    });
    if (numero.leitura === "indisponivel") {
      // Fail CLOSED: a transient error must not silently reopen the leak,
      // and nothing was sent.
      throw new ApiError(
        503,
        "numero_do_atendente_indisponivel",
        undefined,
        ctx.requestId,
        traduzir(
          "We couldn't check this conversation's number. Nothing was sent.",
          ctx.idioma ?? "en",
        ),
      );
    }
    const verdict = vereditoDoNumero(numero.quadro);
    if (!verdict.ok) {
      // #3732: the refusal says WHERE TO GO. In the case measured by the issue, the conversation
      // already belongs to whoever is trying to reply — they couldn't follow the seller …
      const continuation =
        verdict.codigo === CODIGO_NUMERO_DE_OUTRO && isServiceRoleConfigured()
          ? await conversaQueContinua(createAdminClient(), {
              organizationId: ctx.organization_id,
              conversationId: input.conversation_id,
              userId: ctx.actor.id,
            })
          : null;

      // Translate ONCE: when there's a continuation, the sentence comes from the already
      // translated model (`mensagemDaContinua`), with the name appended afterwards.
      const message = continuation
        ? mensagemDaContinua(continuation, (text) => traduzir(text, ctx.idioma ?? "en"))
        : traduzir(MENSAGEM_DO_NUMERO[verdict.codigo], ctx.idioma ?? "en");

      throw new ApiError(
        409,
        verdict.codigo,
        {
          channel_session_id: c.channel_session_id,
          ...(continuation
            ? { conversa_que_continua: { id: continuation.id, nome: continuation.nome, propria: continuation.propria } }
            : {}),
        },
        ctx.requestId,
        message,
      );
    }
  }

  // On channels with a strict window, free text only goes out while the customer
  // has written in the last 24h — outside that, only an approved template, and the platform …
  if (
    (ctx.actor.type === "api_token" || ctx.actor.type === "ai_agent") &&
    input.type !== "template"
  ) {
    const window = estadoDaJanela(
      c.channel_sessions?.provider ?? DEFAULT_CHANNEL_PROVIDER,
      c.last_inbound_at,
      new Date(),
    );
    if (window.tipo === "fechada") {
      throw new ApiError(
        422,
        "janela_fechada",
        {
          codigo: "janela_fechada",
          // `null` = the customer has never written: no window opened, and making up
          // a time would promise a window that never existed.
          ultima_mensagem_do_cliente: c.last_inbound_at,
          use: "template",
          // The same code as the refusal arrives through the status webhook — it's
          // proof that today's refusal is yesterday's silent failure.
          codigo_plataforma: "131047",
        },
        ctx.requestId,
        traduzir(
          "24-hour window closed: free text is rejected by the platform (131047). Send an approved template or wait for the client to write.",
          ctx.idioma ?? "en",
        ),
      );
    }
  }

  if (
    input.media_storage_path &&
    !isMediaPathOwnedBy(input.media_storage_path, c.organization_id, c.id)
  ) {
    throw new ApiError(
      422,
      "invalid_media_path",
      undefined,
      ctx.requestId,
      "media_storage_path outside the conversation.",
    );
  }

  // Only `media_url` (without `media_storage_path`) is downloaded by the gateway: that's the
  // send that needs the anti-SSRF guard, before the row exists.
  if (input.media_url && !input.media_storage_path) {
    try {
      await assertUrlDeMidiaSegura(input.media_url);
    } catch (error) {
      throw new ApiError(
        422,
        "unsafe_media_url",
        { motivo: error instanceof Error ? error.message : "unsafe_url" },
        ctx.requestId,
        "media_url refused: the server can't download that address.",
      );
    }
  }

  let outboundBody = input.body ?? null;
  let outboundMetadata: Record<string, unknown> = { ...(input.metadata ?? {}) };

  // Organization opt-in (`organizations.settings.assinatura_mensagens`).
  const origemDoEmissor = origemDaMensagem(ctx.actor);
  // The agent id is NOT the actor's `id` on every path (#3373).
  const agentId =
    ctx.actor.type === "ai_agent"
      ? (ctx.actor.agent_id ?? ctx.actor.id)
      : ctx.actor.type === "webhook_source"
        ? (ctx.actor.agent_id ?? null)
        : null;
  // The name of the sending agent is read ONCE and serves two consumers:
  const agentName =
    origemDoEmissor === "ai" && agentId !== null
      ? await nomeDoAgenteDeIA(supabase, ctx.organization_id, agentId)
      : null;
  let signature: string | null = null;
  if (origemDoEmissor === "user" || origemDoEmissor === "ai") {
    const { data: orgSignature } = await supabase
      .from("organizations")
      .select("settings")
      .eq("id", ctx.organization_id)
      .maybeSingle();
    const configAss = configAssinatura(orgSignature?.settings);
    const coberta =
      (origemDoEmissor === "user" && configAss.humanos) ||
      (origemDoEmissor === "ai" && configAss.ia);
    if (coberta) {
      let attendantName: string | null = null;
      if (origemDoEmissor === "user" && ctx.actor.type === "user") {
        attendantName = (await nomesDosAtendentes(ctx.organization_id, [ctx.actor.id])).get(ctx.actor.id) ?? null;
      }
      // #3310: with `por_agente` enabled, AI signs with the name of the AGENT WHO
      // SENT (`ai_agents.name`) — with two agents on the same number, the customer …
      signature = linhaDeAssinatura(
        configAss,
        origemDoEmissor,
        attendantName,
        configAss.porAgente ? agentName : null,
      );
    }
  }

  /** The body with the signature, when it applies to this origin and there's text. */
  const channelBody = (text: string | null): string | null =>
    aplicarAssinatura(signature, text) ?? null;

  if (input.type === "contact") {
    const sharedId = input.metadata?.shared_contact_id;
    const inline = input.metadata?.shared_contact;

    if (typeof sharedId === "string" && sharedId.length > 0) {
      const { data: shared, error: sharedErr } = await supabase
        .from("contacts")
        .select("id, display_name, name, phone_number, is_anonymized, is_blocked, is_personal")
        .eq("id", sharedId)
        .eq("organization_id", ctx.organization_id)
        .maybeSingle();
      if (sharedErr) {
        throw new ApiError(500, "internal_error", undefined, ctx.requestId, sharedErr.message);
      }
      if (!shared) {
        throw new ApiError(
          404,
          "not_found",
          undefined,
          ctx.requestId,
          traduzir("Contact not found.", ctx.idioma ?? "en"),
        );
      }
      const row = shared as {
        id: string;
        display_name: string | null;
        name: string | null;
        phone_number: string | null;
        is_anonymized: boolean;
        is_blocked: boolean;
        is_personal: boolean;
      };
      if (row.is_anonymized) {
        throw new ApiError(
          422,
          "contact_anonymized",
          undefined,
          ctx.requestId,
          traduzir("An anonymized contact can't be shared.", ctx.idioma ?? "en"),
        );
      }
      // A personal contact card doesn't go out either (spec 21, step 11): sharing the
      // card would expose the phone through another path.
      if (row.is_personal === true) {
        throw new ApiError(
          403,
          "forbidden",
          undefined,
          ctx.requestId,
          traduzir("Contact marked as personal.", ctx.idioma ?? "en"),
        );
      }
      if (!row.phone_number) {
        throw new ApiError(
          422,
          "missing_phone_number",
          undefined,
          ctx.requestId,
          traduzir("Contact has no phone number to send as a card.", ctx.idioma ?? "en"),
        );
      }
      const displayName = nomeDoContato(row) ?? row.phone_number;
      outboundBody = displayName;
      outboundMetadata = {
        ...outboundMetadata,
        shared_contact: {
          contact_id: row.id,
          name: displayName,
          phone_number: row.phone_number,
        },
      };
    } else if (inline && typeof inline === "object" && !Array.isArray(inline)) {
      const o = inline as Record<string, unknown>;
      const rawPhone = typeof o.phone_number === "string" ? o.phone_number : "";
      const phone = parseDialablePhone(rawPhone);
      if (!phone) {
        throw new ApiError(
          422,
          "invalid_payload",
          undefined,
          ctx.requestId,
          traduzir("Invalid phone number to send as a card.", ctx.idioma ?? "en"),
        );
      }
      const nameRaw = typeof o.name === "string" ? o.name.trim() : "";
      const displayName = nameRaw || phone;
      outboundBody = displayName;
      outboundMetadata = {
        ...outboundMetadata,
        shared_contact: { name: displayName, phone_number: phone },
      };
    } else {
      throw new ApiError(
        422,
        "invalid_payload",
        undefined,
        ctx.requestId,
        traduzir(
          "Provide metadata.shared_contact_id or metadata.shared_contact with a phone number.",
          ctx.idioma ?? "en",
        ),
      );
    }
  }

  const now = new Date().toISOString();
  // The quoted message id comes from the CLIENT. Without confirming it's from the SAME conversation,
  // someone could quote a message from another conversation — and the quote is …
  let quoted: { id: string; external_id: string | null } | null = null;
  if (input.reply_to_message_id) {
    const { data: target } = await supabase
      .from("messages")
      .select("id, external_id")
      .eq("id", input.reply_to_message_id)
      .eq("organization_id", ctx.organization_id)
      .eq("conversation_id", c.id)
      .maybeSingle();

    if (!target) {
      throw new ApiError(
        422,
        "validation_error",
        undefined,
        ctx.requestId,
        traduzir("The quoted message isn't from this conversation.", ctx.idioma ?? "en"),
      );
    }
    quoted = target as { id: string; external_id: string | null };
  }

  // The field exists in the input — the caller declares it —, but recording authorship is
  // decided by ctx, which only the REST route fills after checking the scope …
  if (input.on_behalf_of_user_id && ctx.onBehalfOf?.userId !== input.on_behalf_of_user_id) {
    throw new ApiError(
      403,
      "forbidden",
      undefined,
      ctx.requestId,
      traduzir(
        "Sending on behalf of another user requires the messages:on_behalf scope.",
        ctx.idioma ?? "en",
      ),
    );
  }

  // The BUTTONS the model sends to the customer, stored on the row itself:
  const { [CHAVE_DOS_BOTOES_DO_MODELO]: _customerButtons, ...metadataDeEntrada } = input.metadata ?? {};
  // The name the PERSON gave the file (#4457). The bucket path is born as
  // `out-<uuid>.<ext>`, so it has no readable name;
  const originalAttachmentName = input.media_storage_path
    ? nomeDeArquivoLimpo(input.media_filename)
    : nomeDeArquivoSeguro(input.media_filename);
  const sentTemplateButtons =
    input.type === "template"
      ? await botoesDaDefinicao(supabase, {
          organizationId: ctx.organization_id,
          channelSessionId: c.channel_session_id ?? null,
          name: input.template_name ?? "",
          language: input.template_language ?? "",
        })
      : [];

  const insertRow = {
    ...(ctx.internalMessageId ? { id: ctx.internalMessageId } : {}),
    organization_id: c.organization_id,
    // Stored even when the channel can't quote: the thread exists in OUR
    // history either way, and that's what the screen draws.
    reply_to_message_id: quoted?.id ?? null,
    conversation_id: c.id,
    channel_session_id: c.channel_session_id,
    contact_id: c.contact_id,
    type: input.type,
    direction: "outbound" as const,
    status: "queued",
    body: input.body ?? null,
    media_url: input.media_url ?? null,
    media_mime: input.media_mime ?? null,
    media_storage_path: input.media_storage_path ?? null,
    media_size_bytes: input.media_size_bytes ?? null,
    // Phase 6a of the voice plan: the ORIGINAL text of a voice note, so the
    // thread stays readable after `body` stopped being what the …
    ...(ctx.aiVoiceDerivedText
      ? { media_derived_text: ctx.aiVoiceDerivedText, media_derived_status: "ready" }
      : {}),
    sent_via: origemDaMensagem(ctx.actor),
    sent_by_user_id: ctx.actor.type === "user" ? ctx.actor.id : null,
    // The PERSON, not the token (#1613). It only gets here through the ctx validated in the route
    // — see the refusal above —, and stays in the column for lookup and audit.
    sent_on_behalf_of_user_id: ctx.onBehalfOf?.userId ?? null,
    sent_at: now,
    metadata: {
      // Media-derivation keys (drain anchor, deferred-photo marker)
      // belong to the server:
      ...semChavesDaDerivacao(metadataDeEntrada),
      // Deliberately after the client's `metadata`: the file name is SEND data
      // (#4457), and the API client doesn't overwrite it via metadata.
      ...(originalAttachmentName ? { [CHAVE_DO_NOME_NA_METADATA]: originalAttachmentName } : {}),
      ...(ctx.actor.type === "ai_agent" ? { ai_actor_id: ctx.actor.id } : {}),
      ...(origemDoEmissor === "ai" ? { ai_actor_name: agentName } : {}),
      ...(sentTemplateButtons.length > 0 ? { [CHAVE_DOS_BOTOES_DO_MODELO]: sentTemplateButtons } : {}),
      // Both names travel STORED because the bubble doesn't join: "Fulano ·
      // via {token}" is drawn from the row itself.
      ...(ctx.onBehalfOf
        ? {
            sent_on_behalf: {
              user_id: ctx.onBehalfOf.userId,
              user_name: ctx.onBehalfOf.userName ?? null,
              token_name: ctx.onBehalfOf.tokenName ?? null,
            },
          }
        : {}),
    },
  };

  await guardServiceEffect();
  let { data: created, error: insErr } = await supabase
    .from("messages")
    .insert(insertRow)
    .select(MSG_COLS)
    .single();

  if (insErr?.code === "23505" && ctx.internalMessageId) {
    const existing = await supabase
      .from("messages")
      .select(MSG_COLS)
      .eq("organization_id", ctx.organization_id)
      .eq("id", ctx.internalMessageId)
      .eq("conversation_id", input.conversation_id)
      .single();
    if (existing.error) throw new Error("inline_message_identity_mismatch");
    created = existing.data;
    insErr = null;
    if (
      ["sent", "delivered", "read", "failed"].includes(
        String((created as unknown as Message).status),
      )
    )
      return created as unknown as Message;
  }
  if (insErr || !created) {
    throw new ApiError(
      500,
      "internal_error",
      undefined,
      ctx.requestId,
      insErr?.message ?? "insert_failed",
    );
  }
  let message = created as unknown as Message;

  // The channel comes from the SESSION (migration 0087), not a literal.
  const adapter = getAdapter(c.channel_sessions?.provider ?? DEFAULT_CHANNEL_PROVIDER);
  // Extra-phone record: the reply goes back through the number the person wrote.
  // The channel gate decides who has this.
  const lastInboundChatId = await enderecoDaUltimaRecebida(supabase, {
    provider: c.channel_sessions?.provider,
    isGroup: c.is_group,
    organizationId: ctx.organization_id,
    conversationId: c.id,
    contactId: c.contact_id,
  });
  const chatId = adapter.resolveRecipient({
    isGroup: c.is_group,
    groupChatId: c.group_chat_id,
    phoneNumber: c.contacts?.phone_number,
    waIdentity: c.contacts?.wa_identity,
    waLid: c.contacts?.wa_lid,
    ultimoRecebidoChatId: lastInboundChatId,
  });

  // Re-read at the sink: the operator may have closed the channel while the model
  // was generating the response. Human sending doesn't go through this AI restriction.
  const currentAccess = ctx.actor.type === "user" ? null : await decidirPreGoLiveDoCanalViaSupabase(supabase, {
    organizationId: ctx.organization_id,
    channelSessionId: c.channel_session_id,
    contactPhoneNumber: c.contacts?.phone_number ?? "",
  }).catch(() => ({ permite: false, motivo: "pre_go_live_indisponivel" }));
  if (currentAccess && !currentAccess.permite) {
    const { data: updated, error } = await supabase.from("messages").update({
      status: "failed",
      error_code: currentAccess.motivo === "pre_go_live_indisponivel" ? "pre_go_live_indisponivel" : "pre_go_live",
      error_message: currentAccess.motivo === "pre_go_live_indisponivel"
        ? "We couldn't check the AI's access. No message was sent."
        : "Automatic sending blocked by the channel's test mode.",
    }).eq("organization_id", ctx.organization_id).eq("id", message.id).select(MSG_COLS).single();
    if (error || !updated) throw new ApiError(500, "internal_error", undefined, ctx.requestId, "Couldn't record the sending block.");
    message = updated as unknown as Message;
  } else if (c.channel_sessions?.archived_at) {
    // ARCHIVED channel = channel deleted by the user: the session has been logged out and
    // removed from transport, and the official channel credential has been revoked.
    const { data: updated } = await supabase
      .from("messages")
      .update({
        status: "failed",
        error_code: "channel_archived",
        error_message: "This number was removed from the Connections Center.",
      })
      .eq("id", message.id)
      .select(MSG_COLS)
      .maybeSingle();
    if (updated) message = updated as unknown as Message;
  } else if (canalDesativado(c.channel_sessions?.metadata)) {
    // Channel DISABLED by the operator: the rule is not to enter the inbox — and it applies
    // in both directions.
    const { data: updated } = await supabase
      .from("messages")
      .update({
        status: "failed",
        error_code: "channel_disabled",
        error_message: "This channel is turned off. Turn it back on in the Connections Hub to send again.",
      })
      .eq("id", message.id)
      .select(MSG_COLS)
      .maybeSingle();
    if (updated) message = updated as unknown as Message;
  } else if (!adapter.isConfigured()) {
    const { data: updated } = await supabase
      .from("messages")
      .update({
        metadata: { ...(message.metadata ?? {}), queued_reason: adapter.codes.notConfigured },
      })
      .eq("id", message.id)
      .select(MSG_COLS)
      .maybeSingle();
    if (updated) message = updated as unknown as Message;
  } else if (!chatId) {
    const { data: updated } = await supabase
      .from("messages")
      .update({
        status: "failed",
        error_code: "missing_phone_number",
        error_message: "Contact has no phone number for sending WhatsApp messages.",
      })
      .eq("id", message.id)
      .select(MSG_COLS)
      .maybeSingle();
    if (updated) message = updated as unknown as Message;
  } else if (!c.channel_sessions || c.channel_sessions.status !== "WORKING") {
    const { data: updated } = await supabase
      .from("messages")
      .update({
        metadata: {
          ...(message.metadata ?? {}),
          queued_reason: "channel_session_not_working",
        },
      })
      .eq("id", message.id)
      .select(MSG_COLS)
      .maybeSingle();
    if (updated) message = updated as unknown as Message;
  } else {
    try {
      // Each cut's `guardServiceEffect` re-reads the boundary and operation through pg
      // for the execution scope.
      const boundaryAlreadyChecked = hasSameBoundary(currentExecutionBoundary(), ctx.serviceBoundary ?? null);
      const operationAlreadyChecked = mesmaOperacao(currentExecutionAgentOperation(), ctx.agentOperation);
      const checkBoundary = async () => {
        await guardServiceEffect();
        await guardCalendarEffect();
        if (ctx.prospectingDelivery) await assertProspectingDelivery(supabase, ctx.prospectingDelivery);
        if (ctx.meetingDelivery) await assertMeetingDeliverySupabase(supabase, ctx.meetingDelivery);
        if (ctx.proactiveContext) await assertCalendarEffectSupabase(supabase, ctx.proactiveContext);
        if (ctx.serviceBoundary && !boundaryAlreadyChecked)
          await assertServiceBoundarySupabase(supabase, ctx.serviceBoundary);
        if (ctx.approvedReply) await prepareApprovedReplySupabase(supabase, ctx.approvedReply);
        if (ctx.agentOperation && !operationAlreadyChecked)
          await assertAgentOperationSupabase(supabase, ctx.agentOperation);
      };
      // What distinguishes media from text is the presence of `media` in the envelope — the
      // adapter preserves the same branch (and the same error message for each …
      let externalId: string | null;
      if (input.type === "template") {
        // A template has its own path: it doesn't go through `adapter.send` (which handles
        // text/media) because the platform payload is different — and because sending …
        const contrato = await conferirDefinicao(supabase, {
          organizationId: ctx.organization_id,
          // The connection that owns the definition: two numbers have different templates, and
          // checking the wrong number's would approve a send the platform …
          channelSessionId: c.channel_session_id ?? null,
          name: input.template_name ?? "",
          language: input.template_language ?? "",
          values: input.template_values ?? {},
        });

        await checkBoundary();
        externalId = adapter.sendTemplate
          ? (
              await adapter.sendTemplate({
                beforeSend: checkBoundary,
                organizationId: ctx.organization_id,
                sessionRef: resolveSessionRef(c.channel_sessions),
                to: chatId,
                providerConversationId: c.provider_conversation_id,
                name: input.template_name ?? "",
                language: input.template_language ?? "",
                values: input.template_values ?? {},
                contrato,
              })
            ).externalId
          : await sendTemplateForSession(supabase, {
              beforeSend: checkBoundary,
              organizationId: ctx.organization_id,
              // This conversation's connection: with two channels mirroring the same
              // template (official + partner), without it the lookup finds two rows …
              channelSessionId: c.channel_session_id ?? null,
              // THIS connection's number: that's how the screen credential is
              // found for the organization.
              sessionRef: resolveSessionRef(c.channel_sessions),
              to: chatId,
              name: input.template_name ?? "",
              language: input.template_language ?? "",
              values: input.template_values ?? {},
            });
      } else if (input.media_storage_path) {
        // Storage-first: a short-lived signed URL for the channel to download (never base64).
        const admin = createAdminClient();
        const { data: signed, error: signErr } = await admin.storage
          .from("whatsapp-media")
          .createSignedUrl(input.media_storage_path, 600);
        if (signErr || !signed?.signedUrl) {
          throw new Error(`storage_sign_failed: ${signErr?.message ?? "no_url"}`);
        }
        // The ORIGINAL name wins over the bucket's random basename (#4457).
        const filename = nomeDoAnexoParaEnviar(input.media_filename, input.media_storage_path);
        await checkBoundary();
        ({ externalId } = await adapter.send({
          beforeSend: checkBoundary,
          organizationId: ctx.organization_id,
          sessionRef: resolveSessionRef(c.channel_sessions),
          to: chatId,
          providerConversationId: c.provider_conversation_id,
          kind: input.type,
          media: {
            url: signed.signedUrl,
            mime: input.media_mime ?? "application/octet-stream",
            filename,
            caption: channelBody(input.body ?? null),
          },
          // The id the PLATFORM knows, read from the quoted row now — not a
          // copy stored when sending, which could diverge from the row.
          replyToExternalId: quoted?.external_id ?? null,
        }));
      } else if (input.media_url) {
        // The commercial proposal spec already anticipated this ("Send | sendFile with
        // media_url") and it was never wired up:
        const documentName = nomeDoDocumentoParaEnvio({
          nomeExplicito: input.media_filename,
          metadata: input.metadata,
          url: input.media_url,
          mime: input.media_mime,
        });
        await checkBoundary();
        ({ externalId } = await adapter.send({
          beforeSend: checkBoundary,
          organizationId: ctx.organization_id,
          sessionRef: resolveSessionRef(c.channel_sessions),
          to: chatId,
          providerConversationId: c.provider_conversation_id,
          kind: input.type,
          media: {
            url: input.media_url,
            mime: input.media_mime ?? "application/octet-stream",
            filename: documentName,
            caption: channelBody(input.body ?? null),
          },
          replyToExternalId: quoted?.external_id ?? null,
        }));
      } else if (input.type === "contact") {
        const sc = outboundMetadata.shared_contact as
          { name: string; phone_number: string } | undefined;
        if (!sc?.phone_number) {
          throw new Error("contact_payload_missing");
        }
        // The envelope carries the card in an AGNOSTIC format (vCard is a format, not a
        // provider).
        const phone = normalizePhoneForDisplay(sc.phone_number);
        const name = sc.name?.trim() || phone;
        await checkBoundary();
        ({ externalId } = await adapter.send({
          beforeSend: checkBoundary,
          organizationId: ctx.organization_id,
          sessionRef: resolveSessionRef(c.channel_sessions),
          to: chatId,
          providerConversationId: c.provider_conversation_id,
          kind: "contact",
          body: outboundBody ?? name,
          contact: {
            fullName: name,
            phoneNumber: phone,
            whatsappId: phoneToWhatsappId(phone),
            vcard: buildVcard(name, phone),
          },
        }));
      } else {
        await checkBoundary();
        ({ externalId } = await adapter.send({
          beforeSend: checkBoundary,
          organizationId: ctx.organization_id,
          sessionRef: resolveSessionRef(c.channel_sessions),
          to: chatId,
          providerConversationId: c.provider_conversation_id,
          kind: input.type,
          body: channelBody(input.body ?? "") ?? "",
          replyToExternalId: quoted?.external_id ?? null,
        }));
      }

      // The provider has accepted the send. Preserve its receipt even if authority
      // changed after the final beforeSend cut; recognition is not another send.
      if (ctx.meetingDelivery) {
        await assertMeetingDeliverySupabase(supabase, ctx.meetingDelivery);
        if (ctx.serviceBoundary) await assertServiceBoundarySupabase(supabase, ctx.serviceBoundary);
      }
      if (ctx.approvedReply) {
        message=await recordApprovedReplyReceiptSupabase(supabase,ctx.approvedReply,message.id,externalId,
          externalId?(adapter.echoExternalIds?.({externalId,recipient:chatId})??[externalId]):[]) as unknown as Message;
      } else {
      const echoCandidates = externalId
        ? (adapter.echoExternalIds?.({ externalId, recipient: chatId }) ?? [externalId])
        : [];
      const cleanEcho = () =>
        removeOwnSendEcho(supabase, ctx.organization_id, c.id, message.id, externalId, echoCandidates);
      // THE STORED FORM IS THE CHANNEL'S CANONICAL FORM (`adapter.canonicalExternalId`),
      // not the raw id returned by the adapter:
      const canonicalId =
        externalId !== null ? (adapter.canonicalExternalId?.(externalId) ?? externalId) : null;
      const markSent = (withId: boolean) =>
        supabase
          .from("messages")
          .update({
            status: "sent",
            ...(withId ? { external_id: canonicalId } : {}),
            ack: 0,
            // Template-only columns — they answer cost and window-compliance questions
            // later, without scanning jsonb.
            ...(input.type === "template"
              ? { template_name: input.template_name, template_language: input.template_language }
              : {}),
          })
          .eq("id", message.id)
          .select(MSG_COLS)
          .maybeSingle();
      await cleanEcho();
      let { data: updated, error: markError } = await markSent(true);
      // The echo the webhook inserted BETWEEN cleanup and this UPDATE already occupies the id
      // (the echo stores the same form as the send — #1855), and the unique constraint refuses it.
      if (markError?.code === "23505") {
        await cleanEcho();
        ({ data: updated, error: markError } = await markSent(true));
        if (markError?.code === "23505") ({ data: updated } = await markSent(false));
      }
      if (updated) message = updated as unknown as Message;
      }
    } catch (err) {
      if (err instanceof CalendarSkipError) {
        // A commitment skip reaches here through the cut recheck, AFTER the
        // INSERT:
        const protection = err.protection;
        let titulo: string | null = null;
        if (protection.appointment_id) {
          // `try` because this read doesn't decide anything: the UPDATE below does, and an error
          // here (table missing on an old clone, double without the …
          try {
            const { data: appointment } = await supabase
              .from("calendar_appointments")
              .select("title")
              .eq("organization_id", ctx.organization_id)
              .eq("id", protection.appointment_id)
              .maybeSingle();
            titulo = (appointment as { title?: string | null } | null)?.title ?? null;
          } catch {
            titulo = null;
          }
        }
        await supabase
          .from("messages")
          .update({
            status: "failed",
            error_code: MOTIVO_DO_PULO,
            error_message: "Not sent: the contact has an appointment booked and the flow is set not to send.",
            metadata: {
              ...((message.metadata ?? {}) as Record<string, unknown>),
              [CHAVE_DO_PULO]: retratoDoPulo({
                appointment_id: protection.appointment_id,
                motivo: protection.motivo,
                titulo,
              }),
            },
          })
          .eq("id", message.id)
          .eq("organization_id", ctx.organization_id)
          .eq("status", "queued")
          .select("id")
          .maybeSingle();
        throw err;
      }
      if (err instanceof StaleServiceBoundaryError || err instanceof CalendarDeferredError || err instanceof ApprovedReplyReceiptPersistenceError) throw err;
      const msg = err instanceof Error ? err.message : adapter.codes.unknownError;
      // `storage_sign_failed` stays literal: it's OUR Storage failure, not the
      // channel — the signed URL is built before anything touches the adapter.
      const code = msg.startsWith("storage_sign_failed")
        ? "storage_sign_failed"
        : adapter.codes.sendFailed;

      // A missing CREDENTIAL isn't a message failure: the channel isn't connected yet,
      // and the right outcome is `queued` — same as the branch for …
      if (
        adapter.codes.throttled &&
        msg.startsWith(adapter.codes.throttled) &&
        reenvioDesaceleradoAtende(message.sent_via ?? origemDaMensagem(ctx.actor))
      ) {
        const { data: queued } = await supabase
          .from("messages")
          .update({
            status: "queued",
            metadata: { ...(message.metadata ?? {}), queued_reason: adapter.codes.throttled },
          })
          .eq("id", message.id)
          .select(MSG_COLS)
          .maybeSingle();
        if (queued) message = queued as unknown as Message;
        await pedirReenvioDoDesacelerado(supabase, {
          organizationId: ctx.organization_id,
          messageId: message.id,
          queuedReason: adapter.codes.throttled,
          esperaMs: esperaPedidaPeloCanal(msg),
        });
        return message;
      }

      if (msg.startsWith(adapter.codes.notConfigured)) {
        const { data: queued } = await supabase
          .from("messages")
          .update({
            metadata: { ...(message.metadata ?? {}), queued_reason: adapter.codes.notConfigured },
          })
          .eq("id", message.id)
          .select(MSG_COLS)
          .maybeSingle();
        if (queued) message = queued as unknown as Message;
        return message;
      }

      const { data: updated } = await supabase
        .from("messages")
        .update({
          status: "failed",
          error_code: code,
          error_message: msg,
        })
        .eq("id", message.id)
        .select(MSG_COLS)
        .maybeSingle();
      if (updated) {
        message = updated as unknown as Message;
        // The row became `failed` — NOW the integrator needs to know
        // (#1614). This is the path for pre-flight send failures;
        await emitirFalhaDeEntrega(supabase, {
          organizationId: ctx.organization_id,
          source: "messages-send",
          requestId: ctx.requestId,
          falha: {
            message_id: message.id,
            conversation_id: c.id,
            contact_id: c.contact_id,
            contact: c.contacts?.phone_number ?? null,
            sent_via: message.sent_via ?? origemDaMensagem(ctx.actor),
            erro: {
              codigo: message.error_code ?? code,
              titulo: message.error_message ?? msg,
            },
          },
        });
      }
    }
  }

  if (!ctx.approvedReply) {
  const conversationUpdate: {
    last_outbound_at: string;
    last_message_at: string;
    last_message_preview: string;
    unread_count_for_assignee: number;
    bot_silenced_until?: string;
    awaiting_since: string | null;
  } = {
    last_outbound_at: now,
    last_message_at: now,
    last_message_preview: previewFrom({
      body: input.body,
      media_url: input.media_url,
      media_storage_path: input.media_storage_path,
      type: input.type,
    }),
    // A human/CRM reply clears pending state — mirrors fn_mark_conversation_message
    // outbound, which CRM sending doesn't call (it updates columns manually).
    unread_count_for_assignee: 0,
    // It also clears the Queue WAIT (issue #990): the rule is `awaiting_since`, and the value
    // produced by the reply is what `fn_reply_record_receipt` stores …
    awaiting_since: c.last_inbound_at,
  };
  // A human reply through the SCREEN or sending ON BEHALF OF a person (#3421):
  if (ctx.actor.type === "user" || ctx.onBehalfOf) {
    const silenceUntil = extendBotSilence(c.bot_silenced_until, now);
    if (silenceUntil) conversationUpdate.bot_silenced_until = silenceUntil;
  }

  await supabase.from("conversations").update(conversationUpdate).eq("id", c.id);

  // CRM sending doesn't call `fn_mark_conversation_message` — stamp the
  // contact here so /app/contacts reflects the reply (migration 0162).
  void supabase
    .from("contacts")
    .update({ last_activity_at: now })
    .eq("id", c.contact_id)
    .eq("organization_id", c.organization_id)
    .then(({ error }) => {
      if (error)
        logger.warn("messages.send.last_activity_failed", {
          code: error.code,
          message: error.message,
          organization_id: c.organization_id,
          message_id: message.id,
        });
    });

  }
  const a = actorAuditPayload(ctx.actor);
  // Two actors, one row (#1613): `actor_user_id` remains who
  // AUTHENTICATED — null on a token send, as always —, while the token goes in …
  const onBehalfOf = ctx.onBehalfOf ? { on_behalf_of_user_id: ctx.onBehalfOf.userId } : {};
  // Fire-and-forget per audit doctrine: `audit()` never throws and reports its
  // own failure to Sentry.
  void audit({
    action: "message.sent",
    actorUserId: a.actorUserId,
    actorApiTokenId: ctx.onBehalfOf ? apiTokenIdDoActor(ctx.actor) : undefined,
    organizationId: c.organization_id,
    resourceType: "message",
    resourceId: message.id,
    requestId: ctx.requestId,
    metadata: { ...a.metadataActor, ...onBehalfOf, status: message.status, type: message.type },
  });

  // No `await`: the event_log dispatcher consumes `message.sent` by reading
  // later and on its own; nothing in this response depends on the row already existing.
  void supabase
    .rpc("emit_event", {
      p_event_type: "message.sent",
      p_entity_kind: "message",
      p_entity_id: message.id,
      p_payload: { status: message.status, conversation_id: c.id },
      p_metadata: { request_id: ctx.requestId, ...a.metadataActor, ...onBehalfOf },
      p_organization_id: c.organization_id,
    })
    .then(({ error }) => {
      if (error)
        logger.error("messages.send.emit_event_failed", {
          code: error.code,
          message: error.message,
          organization_id: c.organization_id,
          message_id: message.id,
        });
    });

  return message;
}
