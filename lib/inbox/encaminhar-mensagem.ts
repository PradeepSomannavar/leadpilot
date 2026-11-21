/** ENCAMINHAR UMA MENSAGEM — o gesto do botão "Encaminhar" do chat (#2835). */
import type { SupabaseClient } from "@supabase/supabase-js";

import { sendMessageHandler } from "@/app/api/v1/messages/_handler";
import { ApiError } from "@/lib/api/types";
import type { HandlerCtx } from "@/lib/api/handlers/types";
import { canalDesativado } from "@/lib/channels/desativado";
import { assumirConversaAposEnvio } from "@/lib/inbox/assumir-conversa-apos-envio";
import {
  resolverMidiaDoEncaminhamento,
  type MidiaParaEncaminhar,
} from "@/lib/inbox/midia-do-encaminhamento";
import { traduzir } from "@/lib/i18n/dicionario";
import type { SendMessageInput } from "@/lib/schemas";
import type { Message } from "@/lib/types/messaging";

type SB = SupabaseClient;

/** As colunas da mensagem de origem que o encaminhamento de fato lê. */
const COLUNAS_DA_ORIGEM =
  "id, organization_id, conversation_id, type, body, media_url, media_storage_path, media_mime, revoked_at";

export interface MensagemDeOrigem {
  id: string;
  organization_id: string;
  conversation_id: string;
  type: string | null;
  body: string | null;
  media_url: string | null;
  media_storage_path: string | null;
  media_mime: string | null;
  revoked_at: string | null;
}

export interface EncaminharParams {
  /** A mensagem do chat que será encaminhada. */
  messageId: string;
  /** A conversa de destino — existente e acessível à organização. */
  conversationIdDestino: string;
  /**
   * De ONDE veio o pedido. A rota de encaminhamento é de sessão (navegador), e
   * é o que permite a regra "a conversa fica com quem atendeu" valer também …
   */
  via: "session" | "token";
}

/**
 * O motivo pelo qual esta origem NÃO pode ser encaminhada — ou `null` quando
 * nada impede.
 */
export type MotivoNaoEncaminhavel =
  | "apagada"
  | "midia_aguardando"
  | "midia_falhou"
  | "midia_indisponivel"
  | "sem_conteudo";

export function motivoParaNaoEncaminhar(origem: MensagemDeOrigem): MotivoNaoEncaminhavel | null {
  if (origem.revoked_at) return "apagada";
  // Sem texto e sem mídia NENHUMA — nem a externa, nem o objeto no nosso
  // Storage: não há o que transportar.
  if (!origem.body && !origem.media_url && !origem.media_storage_path) return "sem_conteudo";
  return null;
}

/**
 * A frase do motivo, por LITERAL — um ramo por código, para o `traduzir`
 * receber texto que o código escreveu (nunca uma chave montada em runtime).
 */
export function mensagemDoMotivo(
  motivo: MotivoNaoEncaminhavel,
  t: (texto: string) => string,
): string {
  switch (motivo) {
    case "apagada":
      return t("This message was deleted and can't be forwarded.");
    case "midia_aguardando":
      return t(
        "This message's media hasn't reached the CRM yet. Try forwarding again in a few seconds.",
      );
    case "midia_falhou":
      return t(
        "I couldn't prepare this message's media for forwarding. Try again in a moment.",
      );
    // Sem "tente de novo": esta mídia nunca vai poder ser copiada (ex.: a
    // proposta em PDF, que mora fora da pasta da conversa).
    case "midia_indisponivel":
      return t("This media can't be forwarded.");
    case "sem_conteudo":
      return t("Only text or media messages can be forwarded.");
  }
}

/** O corpo `input` do envio, montado a partir da mensagem de origem. */
export function montarEntradaDeEncaminhamento(
  origem: MensagemDeOrigem,
  conversationIdDestino: string,
  midia: MidiaParaEncaminhar,
): SendMessageInput {
  const temMidia = midia.tipo === "copia" || midia.tipo === "externa";
  const entrada: SendMessageInput = {
    conversation_id: conversationIdDestino,
    // Com mídia, o tipo é o da origem (image/video/…); só texto é `text`.
    type: (temMidia ? (origem.type ?? "text") : "text") as SendMessageInput["type"],
    metadata: {
      forwarded_from_message_id: origem.id,
      forwarded_from_conversation_id: origem.conversation_id,
    },
  };
  if (origem.body) entrada.body = origem.body;
  // Mídia do NOSSO Storage vai por `media_storage_path` — o handler assina o
  // objeto e manda a URL assinada. A URL crua do provedor NUNCA viaja daqui.
  if (midia.tipo === "copia") {
    entrada.media_storage_path = midia.media_storage_path;
    if (midia.media_mime) entrada.media_mime = midia.media_mime;
  } else if (midia.tipo === "externa") {
    entrada.media_url = midia.media_url;
    if (midia.media_mime) entrada.media_mime = midia.media_mime;
  }
  return entrada;
}

/**
 * Lê a mensagem de origem da organização. `404` quando não existe (ou é de
 * outra organização — o filtro por `organization_id` é o que separa os …
 */
async function lerOrigem(supabase: SB, ctx: HandlerCtx, messageId: string): Promise<MensagemDeOrigem> {
  const { data, error } = await supabase
    .from("messages")
    .select(COLUNAS_DA_ORIGEM)
    .eq("id", messageId)
    .eq("organization_id", ctx.organization_id)
    .maybeSingle();
  if (error) {
    throw new ApiError(500, "internal_error", undefined, ctx.requestId, error.message);
  }
  if (!data) {
    throw new ApiError(
      404,
      "not_found",
      undefined,
      ctx.requestId,
      traduzir("Message not found.", ctx.idioma ?? "en"),
    );
  }
  return data as unknown as MensagemDeOrigem;
}

/**
 * Valida o destino e FALHA ALTO quando ele não tem canal que possa enviar
 * (critério c). As três recusas, do mais óbvio ao mais sutil:
 */
async function validarDestino(
  supabase: SB,
  ctx: HandlerCtx,
  conversationIdDestino: string,
): Promise<void> {
  const t = (texto: string) => traduzir(texto, ctx.idioma ?? "en");

  const { data: destino, error: erroDestino } = await supabase
    .from("conversations")
    .select("id, channel_session_id")
    .eq("id", conversationIdDestino)
    .eq("organization_id", ctx.organization_id)
    .maybeSingle();
  if (erroDestino) {
    throw new ApiError(500, "internal_error", undefined, ctx.requestId, erroDestino.message);
  }
  const linha = destino as { id: string; channel_session_id: string | null } | null;
  if (!linha) {
    throw new ApiError(
      422,
      "destino_invalido",
      undefined,
      ctx.requestId,
      t("Choose a destination conversation from this organization."),
    );
  }
  if (!linha.channel_session_id) {
    throw new ApiError(
      422,
      "destino_sem_canal",
      undefined,
      ctx.requestId,
      t("The destination conversation has no sending channel."),
    );
  }

  const { data: sessao, error: erroSessao } = await supabase
    .from("channel_sessions")
    .select("id, metadata")
    .eq("id", linha.channel_session_id)
    .eq("organization_id", ctx.organization_id)
    .maybeSingle();
  if (erroSessao) {
    throw new ApiError(500, "internal_error", undefined, ctx.requestId, erroSessao.message);
  }
  if (!sessao) {
    throw new ApiError(
      422,
      "destino_sem_canal",
      undefined,
      ctx.requestId,
      t("The destination conversation has no sending channel."),
    );
  }
  if (canalDesativado((sessao as { metadata?: unknown }).metadata)) {
    throw new ApiError(
      422,
      "canal_desativado",
      undefined,
      ctx.requestId,
      t("The destination conversation's channel is turned off. Turn it back on to forward."),
    );
  }
}

/**
 * Encaminha a mensagem `messageId` para a conversa `conversationIdDestino`,
 * pelo MESMO caminho de envio do Inbox (`sendMessageHandler`).
 */
export async function encaminharMensagem(
  supabase: SB,
  ctx: HandlerCtx,
  params: EncaminharParams,
): Promise<Message> {
  const t = (texto: string) => traduzir(texto, ctx.idioma ?? "en");
  const origem = await lerOrigem(supabase, ctx, params.messageId);

  const motivo = motivoParaNaoEncaminhar(origem);
  if (motivo) {
    throw new ApiError(422, "nao_encaminhavel", undefined, ctx.requestId, mensagemDoMotivo(motivo, t));
  }

  // O destino primeiro: recusar antes de copiar qualquer objeto evita encher a
  // pasta de uma conversa que nem pode receber.
  await validarDestino(supabase, ctx, params.conversationIdDestino);

  const midia = await resolverMidiaDoEncaminhamento(origem, params.conversationIdDestino);
  if (midia.tipo === "aguardando" || midia.tipo === "falhou" || midia.tipo === "fora_da_conversa") {
    const motivoDaMidia: MotivoNaoEncaminhavel =
      midia.tipo === "aguardando"
        ? "midia_aguardando"
        : midia.tipo === "falhou"
          ? "midia_falhou"
          : "midia_indisponivel";
    throw new ApiError(422, "nao_encaminhavel", undefined, ctx.requestId, mensagemDoMotivo(motivoDaMidia, t));
  }

  const message = await sendMessageHandler(
    supabase,
    ctx,
    montarEntradaDeEncaminhamento(origem, params.conversationIdDestino, midia),
  );

  // Encaminhar é responder: a conversa do destino é assumida pela MESMA regra
  // do envio normal, quando a empresa ligou "a conversa fica com quem atendeu".
  await assumirConversaAposEnvio({
    supabase,
    organizationId: ctx.organization_id,
    actor: ctx.actor,
    requestId: ctx.requestId,
    via: params.via,
    conversationId: message.conversation_id,
    status: message.status,
  });

  return message;
}
