import { assertProspectingDelivery } from "@/lib/prospecting/guard";
import { assertAgentOperationSupabase, mesmaOperacao } from "@/lib/ai/agents/operation";
import {
  assertApprovedReplySupabase,
  recordApprovedReplyReceiptSupabase,
  ApprovedReplyReceiptPersistenceError,
  prepareApprovedReplySupabase,
} from "@/lib/ai/replies/delivery";
import { assertMeetingDeliverySupabase } from "@/lib/agenda/meet-delivery";
import { AgendaDeferredError } from "@/lib/agenda/protecao-followup";
import { AgendaPuladoError, MOTIVO_DO_PULO } from "@/lib/agenda/escolha-no-envio";
import { assertAgendaEffectSupabase, guardAgendaEffect } from "@/lib/agenda/efeito";
import { CHAVE_DO_PULO, retratoDoPulo } from "@/lib/inbox/pulo-da-agenda";
import { mesmaFronteira, StaleServiceBoundaryError } from "@/lib/atendimento/fronteira";
import { assertServiceBoundarySupabase } from "@/lib/atendimento/origem";
import {
  currentExecutionAgentOperation,
  currentExecutionBoundary,
  guardServiceEffect,
} from "@/lib/atendimento/fronteira-server";
import { logger } from "@/lib/logger";
/** Core handlers para messages (list + send). */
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
 * Remove a linha que o WEBHOOK criou para a mensagem que ESTE envio acabou de
 * mandar — o "eco do próprio envio".
 */
async function removerEcoDoProprioEnvio(
  supabase: SB,
  organizationId: string,
  conversationId: string,
  minhaLinhaId: string,
  externalId: string | null,
  candidatos: string[],
): Promise<void> {
  if (!externalId || candidatos.length === 0) return;

  // BLINDADO DE PROPÓSITO. Esta chamada roda dentro do `try` do envio, e a
  // mensagem JÁ SAIU quando chegamos aqui:
  try {
    const { error } = await supabase
      .from("messages")
      .delete()
      .eq("organization_id", organizationId)
      .eq("conversation_id", conversationId)
      .eq("sent_via", "external_device")
      .in("external_id", candidatos)
      // ⚠️ SEGUNDA CAMADA, SEM COBERTURA POSSÍVEL — escrito porque medi: trocar
      // este `neq` por um que nunca casa deixa a suíte VERDE. O filtro de
      // `sent_via` acima já exclui a linha deste envio (que nasce `user`, `ai`,
      // `automation` ou `system`, nunca `external_device`), então nenhum teste
      // alcança esta cláusula.
      // Fica porque o desfecho que ela impede é o pior que esta função poderia
      // produzir: apagar a própria mensagem que acabou de ser entregue. Quem
      // mexer no filtro de cima não vai ser avisado por teste nenhum.
      .neq("id", minhaLinhaId);
    if (error)
      console.error("[messages.send] não consegui remover o eco do próprio envio", error.message);

    // O LIMITE CONHECIDO de `wahaEchoExternalIds` (@lid × @c.us): o composto que
    // construímos usa o chat do ENVIO, e o NOWEB pode ecoar com o outro formato …
    const bare = externalId.slice(externalId.lastIndexOf("_") + 1);
    if (bare.length >= 16 && candidatos.some((c) => c.startsWith("true_"))) {
      const { error: erroSufixo } = await supabase
        .from("messages")
        .delete()
        .eq("organization_id", organizationId)
        .eq("conversation_id", conversationId)
        .eq("sent_via", "external_device")
        .like("external_id", `%\\_${bare}`)
        .neq("id", minhaLinhaId);
      if (erroSufixo)
        console.error("[messages.send] não consegui remover o eco por sufixo", erroSufixo.message);
    }
  } catch (err) {
    console.error(
      "[messages.send] a remoção do eco lançou",
      err instanceof Error ? err.message : err,
    );
  }
}

/** De quem é esta linha, no vocabulário de `messages.sent_via`. */
export function origemDaMensagem(actor: Actor): "user" | "ai" | "automation" | "system" {
  if (actor.type === "user") return "user";
  // TOKEN DE SERVIDOR é integração, não IA (#866): quem manda é um sistema de
  // fora, e chamar isso de "IA" inflava o número do agente no painel e punha o …
  if (actor.type === "api_token") return "system";
  // A regra dispara, mas nem sempre ESCREVE. A ação "Mensagem escrita pela IA"
  // manda texto de um agente publicado com este mesmo ator, e a decisão da #652 …
  if (actor.type === "webhook_source") {
    // Os dois retornos são LITERAIS de propósito: `rotulo-de-origem-tem-emissor`
    // lê o corpo desta função e conta como emissor cada literal devolvido, para …
    if (actor.textoEscritoPelaIA) return "ai";
    return "automation";
  }
  return "ai";
}

const MSG_COLS =
  "id, organization_id, conversation_id, channel_session_id, contact_id, external_id, type, direction, status, ack, error_code, error_message, body, media_url, media_mime, media_size_bytes, media_storage_path, media_derived_text, media_derived_status, sent_via, sent_by_user_id, sent_on_behalf_of_user_id, sent_at, delivered_at, read_at, metadata, edited_at, revoked_at, reply_to_message_id, created_at, template_name, template_language, updated_at";

/**
 * `Actor.type` → o vocabulário de `messages.sent_via` (o CHECK da coluna:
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
 * O `api_tokens.id` de quem enviou, para a coluna `actor_api_token_id` do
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
   * O desempate do meio (ver a ordem em `listMessagesHandler`). Opcional porque
   * um cursor emitido antes dele — numa aba aberta durante a atualização — não …
   */
  created_at?: string;
}

function encodeMsgCursor(p: MsgCursorPayload): string {
  return Buffer.from(JSON.stringify(p), "utf8").toString("base64url");
}
/** Os valores do cursor entram por interpolação no `.or()` do PostgREST. */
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
  // Pessoal não é alcançável nem pelo histórico (spec 21, etapa 7):
  const { data: donas } = await supabase
    .from("conversations")
    .select("contact_id")
    .eq("id", conversationId)
    .eq("organization_id", ctx.organization_id)
    .limit(1);
  const contatoId = ((donas ?? []) as Array<{ contact_id?: string | null }>)[0]?.contact_id ?? null;
  let ehPessoal = false;
  if (contatoId) {
    const { data: contato } = await supabase
      .from("contacts")
      .select("is_personal")
      .eq("id", contatoId)
      .eq("organization_id", ctx.organization_id)
      .limit(1);
    ehPessoal = ((contato ?? []) as Array<{ is_personal?: boolean }>)[0]?.is_personal === true;
  }
  if (ehPessoal) {
    throw new ApiError(
      404,
      "not_found",
      undefined,
      ctx.requestId,
      traduzir("Conversation not found.", ctx.idioma ?? "en"),
    );
  }

  // A CONSULTA VAI DO MAIS NOVO PARA O MAIS VELHO — de propósito.
  let query = supabase
    .from("messages")
    .select(MSG_COLS)
    .eq("conversation_id", conversationId)
    .eq("organization_id", ctx.organization_id)
    .order("sent_at", { ascending: false })
    // DESEMPATE PELA CHEGADA, não pelo id.
    //
    // `sent_at` vem do canal com precisão de SEGUNDO (a API oficial da Meta manda
    // `timestamp` em segundos). Quem manda 3 fotos de uma vez gera 3 mensagens no
    // mesmo `sent_at`, e o `id` é `uuid_generate_v4()` — sorteado. Desempatar por
    // ele punha as fotos em ordem aleatória: medido numa instalação real em
    // 09/11/2026, Foto 1-2-3 e PDF 1-2-3 apareceram 3-2-1. `created_at` é o
    // instante (com microssegundos) em que cada uma foi gravada, na ordem em que
    // o canal as entregou. O `id` fica por último, só para a ordem ser total.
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
        : // Cursor anterior ao desempate pela chegada: segue o critério antigo.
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

  // Em ordem decrescente, o ÚLTIMO da página é o mais antigo dela — é dele que
  // sai o cursor, porque a próxima página é a que vem ANTES no tempo.
  const oldest = page[page.length - 1];
  const cursor =
    hasMore && oldest
      ? encodeMsgCursor({ sent_at: oldest.sent_at, created_at: oldest.created_at, id: oldest.id })
      : null;

  // A RESPOSTA continua cronológica (antigo → novo), igual a antes: o consumidor
  // renderiza de cima para baixo sem mudar nada.
  let portaLigada = false;
  if (page.some((m) => m.direction === "inbound" && m.revoked_at != null)) {
    const { data: orgs } = await supabase
      .from("organizations")
      .select("settings")
      .eq("id", ctx.organization_id)
      .limit(1);
    const settings = ((orgs ?? []) as Array<{ settings?: unknown }>)[0]?.settings ?? null;
    portaLigada = perfisDoTextoRetido(settings).length > 0;
  }
  return {
    messages: page.map((m) => mascararTextoRetido(m, portaLigada)).reverse(),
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
 * Atendente respondeu manualmente → IA fica quieta nesta conversa por uma janela curta,
 * renovada a cada mensagem humana (sliding window).
 */
const HUMAN_REPLY_SILENCE_MS = 5 * 60 * 1000;

/**
 * Postgres 'infinity' (handoff permanente — regex/tool/orquestrador) chega do PostgREST
 * como o literal texto "infinity", que `new Date(...)` não parseia.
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
  // Organização parada (suspensa, redigida, arquivada) não envia nada.
  await assertOrgOperante(supabase, ctx.organization_id);
  if (ctx.prospectingDelivery) await assertProspectingDelivery(supabase, ctx.prospectingDelivery);
  if (ctx.meetingDelivery) await assertMeetingDeliverySupabase(supabase, ctx.meetingDelivery);
  if (ctx.approvedReply) await assertApprovedReplySupabase(supabase, ctx.approvedReply);
  if (ctx.agentOperation) await assertAgentOperationSupabase(supabase, ctx.agentOperation);
  if (ctx.proactiveContext) await assertAgendaEffectSupabase(supabase, ctx.proactiveContext);
  await guardAgendaEffect();
  ctx = { ...ctx, serviceBoundary: ctx.serviceBoundary ?? currentExecutionBoundary() };
  if (ctx.serviceBoundary) {
    if (
      ctx.serviceBoundary.organization_id !== ctx.organization_id ||
      ctx.serviceBoundary.conversation_id !== input.conversation_id
    )
      throw new StaleServiceBoundaryError();
    await assertServiceBoundarySupabase(supabase, ctx.serviceBoundary);
  }
  // `archived_at` entra pelo helper tolerante porque este é O caminho de saída do
  // sistema inteiro (UI, automação, MCP e o agente passam por aqui):
  const convSelect = (comArchived: boolean) =>
    `id, organization_id, contact_id, channel_session_id, is_group, group_chat_id, bot_silenced_until, provider_conversation_id, last_inbound_at, contacts:contact_id(phone_number, wa_identity, wa_lid, is_blocked, is_personal), channel_sessions:channel_session_id(${CHANNEL_SESSION_REF_COLUMNS}, status, metadata${comArchived ? `, ${ARCHIVED_AT}` : ""})`;
  // O filtro por `organization_id` NÃO é redundância com a RLS — é a única
  // proteção que existe na metade dos chamadores.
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
    /** Thread do provider, quando ele endereça por thread própria (migration 0132). */
    provider_conversation_id: string | null;
    /**
     * Quando chegou a última mensagem do cliente. É a régua da espera da Fila
     * (issue #990):
     */
    last_inbound_at: string | null;
    contacts: {
      phone_number: string | null;
      wa_identity: string | null;
      wa_lid: string | null;
      is_blocked: boolean;
      /** Spec 21: pessoal não recebe por nenhum caminho — o veto é no mesmo ponto do bloqueio. */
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

  // Contato pessoal (spec 21, etapa 11 — critério 7): TUDO recusado, manual ou
  // automático, no mesmo ponto do bloqueio — sem exceção para gerente (a spec …
  if (c.contacts?.is_personal === true) {
    throw new ApiError(
      403,
      "forbidden",
      undefined,
      ctx.requestId,
      traduzir("Contact marked as personal.", ctx.idioma ?? "en"),
    );
  }

  // O envio sai pela sessão da CONVERSA (`c.channel_session_id`), e essa sessão é
  // o telefone de uma PESSOA.
  if (ctx.actor.type === "user") {
    const numero = await quadroDoNumero(supabase, {
      organizationId: ctx.organization_id,
      channelSessionId: c.channel_session_id ?? null,
      provider: c.channel_sessions?.provider ?? null,
      userId: ctx.actor.id,
    });
    if (numero.leitura === "indisponivel") {
      // Falha FECHADA: um erro transitório não pode reabrir o vazamento em
      // silêncio, e nada foi enviado.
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
    const veredito = vereditoDoNumero(numero.quadro);
    if (!veredito.ok) {
      // #3732: a recusa diz PARA ONDE IR. No caso que a issue mediu a conversa
      // já é de quem está tentando responder — ela não pôde seguir o vendedor …
      const continua =
        veredito.codigo === CODIGO_NUMERO_DE_OUTRO && isServiceRoleConfigured()
          ? await conversaQueContinua(createAdminClient(), {
              organizationId: ctx.organization_id,
              conversationId: input.conversation_id,
              userId: ctx.actor.id,
            })
          : null;

      // Traduz UMA vez: quando há continuação, a frase vem do modelo já
      // traduzido (`mensagemDaContinua`), com o nome colado depois.
      const mensagem = continua
        ? mensagemDaContinua(continua, (texto) => traduzir(texto, ctx.idioma ?? "en"))
        : traduzir(MENSAGEM_DO_NUMERO[veredito.codigo], ctx.idioma ?? "en");

      throw new ApiError(
        409,
        veredito.codigo,
        {
          channel_session_id: c.channel_session_id,
          ...(continua
            ? { conversa_que_continua: { id: continua.id, nome: continua.nome, propria: continua.propria } }
            : {}),
        },
        ctx.requestId,
        mensagem,
      );
    }
  }

  // Em canal com hetero-restrição, texto livre só sai enquanto o cliente
  // escreveu nas últimas 24h — fora disso só modelo aprovado, e a plataforma …
  if (
    (ctx.actor.type === "api_token" || ctx.actor.type === "ai_agent") &&
    input.type !== "template"
  ) {
    const janela = estadoDaJanela(
      c.channel_sessions?.provider ?? DEFAULT_CHANNEL_PROVIDER,
      c.last_inbound_at,
      new Date(),
    );
    if (janela.tipo === "fechada") {
      throw new ApiError(
        422,
        "janela_fechada",
        {
          codigo: "janela_fechada",
          // `null` = o cliente nunca escreveu: não houve abertura, e inventar
          // um horário seria prometer uma janela que nunca existiu.
          ultima_mensagem_do_cliente: c.last_inbound_at,
          use: "template",
          // O mesmo código que a recusa chega pelo webhook de status — é a
          // prova de que a recusa de hoje é a falha silenciosa de ontem.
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

  // Só `media_url` (sem `media_storage_path`) é baixada pelo gateway: é esse o
  // envio que precisa da guarda anti-SSRF, e antes de a linha existir.
  if (input.media_url && !input.media_storage_path) {
    try {
      await assertUrlDeMidiaSegura(input.media_url);
    } catch (erro) {
      throw new ApiError(
        422,
        "unsafe_media_url",
        { motivo: erro instanceof Error ? erro.message : "unsafe_url" },
        ctx.requestId,
        "media_url refused: the server can't download that address.",
      );
    }
  }

  let outboundBody = input.body ?? null;
  let outboundMetadata: Record<string, unknown> = { ...(input.metadata ?? {}) };

  // Opt-in por organização (`organizations.settings.assinatura_mensagens`).
  const origemDoEmissor = origemDaMensagem(ctx.actor);
  // O id do agente NÃO é o `id` do ator em todo caminho (#3373).
  const idDoAgente =
    ctx.actor.type === "ai_agent"
      ? (ctx.actor.agent_id ?? ctx.actor.id)
      : ctx.actor.type === "webhook_source"
        ? (ctx.actor.agent_id ?? null)
        : null;
  // O nome do agente que enviou é lido UMA vez e serve a dois consumidores:
  const nomeDoAgente =
    origemDoEmissor === "ai" && idDoAgente !== null
      ? await nomeDoAgenteDeIA(supabase, ctx.organization_id, idDoAgente)
      : null;
  let assinatura: string | null = null;
  if (origemDoEmissor === "user" || origemDoEmissor === "ai") {
    const { data: orgAssinatura } = await supabase
      .from("organizations")
      .select("settings")
      .eq("id", ctx.organization_id)
      .maybeSingle();
    const configAss = configAssinatura(orgAssinatura?.settings);
    const coberta =
      (origemDoEmissor === "user" && configAss.humanos) ||
      (origemDoEmissor === "ai" && configAss.ia);
    if (coberta) {
      let nomeDoAtendente: string | null = null;
      if (origemDoEmissor === "user" && ctx.actor.type === "user") {
        nomeDoAtendente = (await nomesDosAtendentes(ctx.organization_id, [ctx.actor.id])).get(ctx.actor.id) ?? null;
      }
      // #3310: com `por_agente` ligado, a IA assina com o nome do AGENTE QUE
      // ENVIOU (`ai_agents.name`) — com dois agentes no mesmo número, o cliente …
      assinatura = linhaDeAssinatura(
        configAss,
        origemDoEmissor,
        nomeDoAtendente,
        configAss.porAgente ? nomeDoAgente : null,
      );
    }
  }

  /** O corpo com a assinatura, quando ela se aplica a esta origem e há texto. */
  const corpoDoCanal = (texto: string | null): string | null =>
    aplicarAssinatura(assinatura, texto) ?? null;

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
      // Cartão de pessoal também não sai (spec 21, etapa 11): compartilhar o
      // cartão entregaria o telefone por outra porta.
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
  // O id da citada vem do CLIENTE. Sem confirmar que ela é da MESMA conversa,
  // alguém poderia citar uma mensagem de outra conversa — e a citação é …
  let citada: { id: string; external_id: string | null } | null = null;
  if (input.reply_to_message_id) {
    const { data: alvo } = await supabase
      .from("messages")
      .select("id, external_id")
      .eq("id", input.reply_to_message_id)
      .eq("organization_id", ctx.organization_id)
      .eq("conversation_id", c.id)
      .maybeSingle();

    if (!alvo) {
      throw new ApiError(
        422,
        "validation_error",
        undefined,
        ctx.requestId,
        traduzir("The quoted message isn't from this conversation.", ctx.idioma ?? "en"),
      );
    }
    citada = alvo as { id: string; external_id: string | null };
  }

  // O campo existe no input — quem o envia o declara —, mas gravar autoria é
  // decisão do ctx, que só a rota REST preenche, depois de checar o escopo …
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

  // Os BOTÕES que o modelo leva ao cliente, gravados na própria linha:
  const { [CHAVE_DOS_BOTOES_DO_MODELO]: _botoesDoCliente, ...metadataDeEntrada } = input.metadata ?? {};
  // O nome que a PESSOA deu ao arquivo (#4457). O caminho no bucket nasce
  // `out-<uuid>.<ext>`, então não há nome legível nele;
  const nomeOriginalDoAnexo = input.media_storage_path
    ? nomeDeArquivoLimpo(input.media_filename)
    : nomeDeArquivoSeguro(input.media_filename);
  const botoesDoModeloEnviado =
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
    // Guardado mesmo quando o canal não sabe citar: o fio existe no NOSSO
    // histórico de qualquer jeito, e é o que a tela desenha.
    reply_to_message_id: citada?.id ?? null,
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
    // Fase 6a do plano de voz: o texto ORIGINAL de uma nota de voz, para a
    // thread continuar legível depois que `body` deixou de ser o que o …
    ...(ctx.aiVoiceDerivedText
      ? { media_derived_text: ctx.aiVoiceDerivedText, media_derived_status: "ready" }
      : {}),
    sent_via: origemDaMensagem(ctx.actor),
    sent_by_user_id: ctx.actor.type === "user" ? ctx.actor.id : null,
    // A PESSOA, não o token (#1613). Só chega aqui pelo ctx validado na rota
    // — ver a recusa acima —, e fica na coluna para consulta e auditoria.
    sent_on_behalf_of_user_id: ctx.onBehalfOf?.userId ?? null,
    sent_at: now,
    metadata: {
      // As chaves da derivação de mídia (âncora do dreno, marca de foto adiada)
      // são do servidor:
      ...semChavesDaDerivacao(metadataDeEntrada),
      // Depois do `metadata` do cliente de propósito: o nome do arquivo é dado
      // do ENVIO (#4457), e o cliente da API não o sobrescreve por metadata.
      ...(nomeOriginalDoAnexo ? { [CHAVE_DO_NOME_NA_METADATA]: nomeOriginalDoAnexo } : {}),
      ...(ctx.actor.type === "ai_agent" ? { ai_actor_id: ctx.actor.id } : {}),
      ...(origemDoEmissor === "ai" ? { ai_actor_name: nomeDoAgente } : {}),
      ...(botoesDoModeloEnviado.length > 0 ? { [CHAVE_DOS_BOTOES_DO_MODELO]: botoesDoModeloEnviado } : {}),
      // Os dois nomes viajam GRAVADOS porque o balão não faz join: "Fulano ·
      // via {token}" é desenhado da própria linha.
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

  // O canal vem da SESSÃO (migration 0087), não de um literal.
  const adapter = getAdapter(c.channel_sessions?.provider ?? DEFAULT_CHANNEL_PROVIDER);
  // Ficha com telefone extra: a resposta volta pelo número que a pessoa escreveu.
  // A porta de canal decide quem tem isso.
  const ultimoRecebidoChatId = await enderecoDaUltimaRecebida(supabase, {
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
    ultimoRecebidoChatId,
  });

  // Releitura no sink: o operador pode ter fechado o canal enquanto o modelo
  // gerava a resposta. Envio humano não passa por esta restrição da IA.
  const acessoAtual = ctx.actor.type === "user" ? null : await decidirPreGoLiveDoCanalViaSupabase(supabase, {
    organizationId: ctx.organization_id,
    channelSessionId: c.channel_session_id,
    contactPhoneNumber: c.contacts?.phone_number ?? "",
  }).catch(() => ({ permite: false, motivo: "pre_go_live_indisponivel" }));
  if (acessoAtual && !acessoAtual.permite) {
    const { data: updated, error } = await supabase.from("messages").update({
      status: "failed",
      error_code: acessoAtual.motivo === "pre_go_live_indisponivel" ? "pre_go_live_indisponivel" : "pre_go_live",
      error_message: acessoAtual.motivo === "pre_go_live_indisponivel"
        ? "We couldn't check the AI's access. No message was sent."
        : "Automatic sending blocked by the channel's test mode.",
    }).eq("organization_id", ctx.organization_id).eq("id", message.id).select(MSG_COLS).single();
    if (error || !updated) throw new ApiError(500, "internal_error", undefined, ctx.requestId, "Couldn't record the sending block.");
    message = updated as unknown as Message;
  } else if (c.channel_sessions?.archived_at) {
    // Canal ARQUIVADO = canal excluído pelo usuário: a sessão já foi deslogada e
    // removida do transporte, e a credencial do canal oficial já foi revogada.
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
    // Canal DESATIVADO pelo operador: a lei é não entrar na inbox — e ela vale
    // nos dois sentidos.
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
      // O `guardServiceEffect` de cada corte relê, pelo pg, a fronteira e a operação do
      // escopo de execução.
      const fronteiraJaConferida = mesmaFronteira(currentExecutionBoundary(), ctx.serviceBoundary ?? null);
      const operacaoJaConferida = mesmaOperacao(currentExecutionAgentOperation(), ctx.agentOperation);
      const checkBoundary = async () => {
        await guardServiceEffect();
        await guardAgendaEffect();
        if (ctx.prospectingDelivery) await assertProspectingDelivery(supabase, ctx.prospectingDelivery);
        if (ctx.meetingDelivery) await assertMeetingDeliverySupabase(supabase, ctx.meetingDelivery);
        if (ctx.proactiveContext) await assertAgendaEffectSupabase(supabase, ctx.proactiveContext);
        if (ctx.serviceBoundary && !fronteiraJaConferida)
          await assertServiceBoundarySupabase(supabase, ctx.serviceBoundary);
        if (ctx.approvedReply) await prepareApprovedReplySupabase(supabase, ctx.approvedReply);
        if (ctx.agentOperation && !operacaoJaConferida)
          await assertAgentOperationSupabase(supabase, ctx.agentOperation);
      };
      // O que separa mídia de texto é a presença de `media` no envelope — o
      // adapter preserva o mesmo branch (e a mesma mensagem de erro de cada …
      let externalId: string | null;
      if (input.type === "template") {
        // Template é caminho próprio: não passa pelo `adapter.send` (que fala em
        // texto/mídia) porque o payload da plataforma é outro — e porque o envio …
        const contrato = await conferirDefinicao(supabase, {
          organizationId: ctx.organization_id,
          // A conexão dona da definição: dois números têm modelos diferentes, e
          // conferir a do número errado aprovaria um envio que a plataforma …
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
              // A conexão desta conversa: com dois canais espelhando o mesmo
              // modelo (oficial + parceiro), sem ela a busca acha duas linhas …
              channelSessionId: c.channel_session_id ?? null,
              // O número DESTA conexão: é por ele (com a organização) que a
              // credencial da tela é achada.
              sessionRef: resolveSessionRef(c.channel_sessions),
              to: chatId,
              name: input.template_name ?? "",
              language: input.template_language ?? "",
              values: input.template_values ?? {},
            });
      } else if (input.media_storage_path) {
        // Storage-first: signed URL curta só pro canal baixar (nunca base64).
        const admin = createAdminClient();
        const { data: signed, error: signErr } = await admin.storage
          .from("whatsapp-media")
          .createSignedUrl(input.media_storage_path, 600);
        if (signErr || !signed?.signedUrl) {
          throw new Error(`storage_sign_failed: ${signErr?.message ?? "no_url"}`);
        }
        // O nome ORIGINAL vence o basename aleatório do bucket (#4457).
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
            caption: corpoDoCanal(input.body ?? null),
          },
          // O id que a PLATAFORMA conhece, lido da linha citada agora — não uma
          // cópia guardada no envio, que poderia divergir da linha.
          replyToExternalId: citada?.external_id ?? null,
        }));
      } else if (input.media_url) {
        // A spec da proposta comercial já previa isto ("Enviar | sendFile com
        // media_url") e nunca chegou a ser ligado:
        const nomeDoDocumento = nomeDoDocumentoParaEnvio({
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
            filename: nomeDoDocumento,
            caption: corpoDoCanal(input.body ?? null),
          },
          replyToExternalId: citada?.external_id ?? null,
        }));
      } else if (input.type === "contact") {
        const sc = outboundMetadata.shared_contact as
          { name: string; phone_number: string } | undefined;
        if (!sc?.phone_number) {
          throw new Error("contact_payload_missing");
        }
        // O envelope leva o cartão em formato AGNÓSTICO (vCard é formato, não
        // provider).
        const telefone = normalizePhoneForDisplay(sc.phone_number);
        const nome = sc.name?.trim() || telefone;
        await checkBoundary();
        ({ externalId } = await adapter.send({
          beforeSend: checkBoundary,
          organizationId: ctx.organization_id,
          sessionRef: resolveSessionRef(c.channel_sessions),
          to: chatId,
          providerConversationId: c.provider_conversation_id,
          kind: "contact",
          body: outboundBody ?? nome,
          contact: {
            fullName: nome,
            phoneNumber: telefone,
            whatsappId: phoneToWhatsappId(telefone),
            vcard: buildVcard(nome, telefone),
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
          body: corpoDoCanal(input.body ?? "") ?? "",
          replyToExternalId: citada?.external_id ?? null,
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
      const candidatosDoEco = externalId
        ? (adapter.echoExternalIds?.({ externalId, recipient: chatId }) ?? [externalId])
        : [];
      const limparEco = () =>
        removerEcoDoProprioEnvio(supabase, ctx.organization_id, c.id, message.id, externalId, candidatosDoEco);
      // A FORMA GRAVADA É A CANÔNICA DO CANAL (`adapter.canonicalExternalId`),
      // não o id cru que o adapter devolveu:
      const idCanonico =
        externalId !== null ? (adapter.canonicalExternalId?.(externalId) ?? externalId) : null;
      const marcarEnviada = (comId: boolean) =>
        supabase
          .from("messages")
          .update({
            status: "sent",
            ...(comId ? { external_id: idCanonico } : {}),
            ack: 0,
            // Colunas só do template — é o que responde custo e conformidade de
            // janela depois, sem varrer jsonb.
            ...(input.type === "template"
              ? { template_name: input.template_name, template_language: input.template_language }
              : {}),
          })
          .eq("id", message.id)
          .select(MSG_COLS)
          .maybeSingle();
      await limparEco();
      let { data: updated, error: erroAoMarcar } = await marcarEnviada(true);
      // O eco que o webhook inseriu ENTRE a limpeza e este UPDATE já ocupa o id
      // (o eco grava a mesma forma que o envio — #1855), e o unique recusa.
      if (erroAoMarcar?.code === "23505") {
        await limparEco();
        ({ data: updated, error: erroAoMarcar } = await marcarEnviada(true));
        if (erroAoMarcar?.code === "23505") ({ data: updated } = await marcarEnviada(false));
      }
      if (updated) message = updated as unknown as Message;
      }
    } catch (err) {
      if (err instanceof AgendaPuladoError) {
        // O pulo por compromisso chega aqui pelo recheck do corte, DEPOIS do
        // INSERT:
        const protecao = err.protection;
        let titulo: string | null = null;
        if (protecao.appointment_id) {
          // `try` porque esta leitura não decide nada: o que decide é o UPDATE
          // abaixo, e um erro aqui (tabela ausente num clone antigo, dublê sem o …
          try {
            const { data: compromisso } = await supabase
              .from("calendar_appointments")
              .select("title")
              .eq("organization_id", ctx.organization_id)
              .eq("id", protecao.appointment_id)
              .maybeSingle();
            titulo = (compromisso as { title?: string | null } | null)?.title ?? null;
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
                appointment_id: protecao.appointment_id,
                motivo: protecao.motivo,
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
      if (err instanceof StaleServiceBoundaryError || err instanceof AgendaDeferredError || err instanceof ApprovedReplyReceiptPersistenceError) throw err;
      const msg = err instanceof Error ? err.message : adapter.codes.unknownError;
      // `storage_sign_failed` fica literal: é falha do NOSSO Storage, não do
      // canal — a URL assinada é montada antes de qualquer coisa tocar o adapter.
      const code = msg.startsWith("storage_sign_failed")
        ? "storage_sign_failed"
        : adapter.codes.sendFailed;

      // Falta de CREDENCIAL não é falha desta mensagem: é canal ainda não
      // conectado, e o desfecho certo é `queued` — a mesma coisa que o ramo de …
      if (
        adapter.codes.throttled &&
        msg.startsWith(adapter.codes.throttled) &&
        reenvioDesaceleradoAtende(message.sent_via ?? origemDaMensagem(ctx.actor))
      ) {
        const { data: emFila } = await supabase
          .from("messages")
          .update({
            status: "queued",
            metadata: { ...(message.metadata ?? {}), queued_reason: adapter.codes.throttled },
          })
          .eq("id", message.id)
          .select(MSG_COLS)
          .maybeSingle();
        if (emFila) message = emFila as unknown as Message;
        await pedirReenvioDoDesacelerado(supabase, {
          organizationId: ctx.organization_id,
          messageId: message.id,
          queuedReason: adapter.codes.throttled,
          esperaMs: esperaPedidaPeloCanal(msg),
        });
        return message;
      }

      if (msg.startsWith(adapter.codes.notConfigured)) {
        const { data: emFila } = await supabase
          .from("messages")
          .update({
            metadata: { ...(message.metadata ?? {}), queued_reason: adapter.codes.notConfigured },
          })
          .eq("id", message.id)
          .select(MSG_COLS)
          .maybeSingle();
        if (emFila) message = emFila as unknown as Message;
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
        // A linha passou a `failed` — é AGORA que o integrador tem de saber
        // (#1614). Este é o caminho das falhas de PRÉ-VOO do envio;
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
    // Resposta humana/CRM zera pendências — espelha fn_mark_conversation_message
    // outbound, que o envio pelo CRM não chama (só atualiza colunas à mão).
    unread_count_for_assignee: 0,
    // E zera a ESPERA da Fila (issue #990): a régua é `awaiting_since`, e o valor
    // que a resposta produz é o que `fn_reply_record_receipt` grava …
    awaiting_since: c.last_inbound_at,
  };
  // Resposta humana pela TELA ou envio EM NOME DE uma pessoa (#3421):
  if (ctx.actor.type === "user" || ctx.onBehalfOf) {
    const silenceUntil = extendBotSilence(c.bot_silenced_until, now);
    if (silenceUntil) conversationUpdate.bot_silenced_until = silenceUntil;
  }

  await supabase.from("conversations").update(conversationUpdate).eq("id", c.id);

  // Envio pelo CRM não passa por `fn_mark_conversation_message` — carimba o
  // contato aqui para /app/contacts refletir a resposta (migration 0162).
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
  // Dois atores, uma linha (#1613): o `actor_user_id` continua sendo quem
  // AUTENTICOU — nulo num envio por token, como sempre foi —, o token vai no …
  const emNomeDe = ctx.onBehalfOf ? { on_behalf_of_user_id: ctx.onBehalfOf.userId } : {};
  // Fire-and-forget pela doutrina de audit: `audit()` nunca lança e reporta a
  // própria falha ao Sentry.
  void audit({
    action: "message.sent",
    actorUserId: a.actorUserId,
    actorApiTokenId: ctx.onBehalfOf ? apiTokenIdDoActor(ctx.actor) : undefined,
    organizationId: c.organization_id,
    resourceType: "message",
    resourceId: message.id,
    requestId: ctx.requestId,
    metadata: { ...a.metadataActor, ...emNomeDe, status: message.status, type: message.type },
  });

  // Sem `await`: quem consome `message.sent` é o dispatcher do event_log, que lê
  // depois e por conta própria; nada nesta resposta depende de a linha já existir.
  void supabase
    .rpc("emit_event", {
      p_event_type: "message.sent",
      p_entity_kind: "message",
      p_entity_id: message.id,
      p_payload: { status: message.status, conversation_id: c.id },
      p_metadata: { request_id: ctx.requestId, ...a.metadataActor, ...emNomeDe },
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
