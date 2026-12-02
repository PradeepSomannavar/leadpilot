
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


const COLUMNS_OF_SOURCE =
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

  messageId: string;

  conversationIdDestino: string;

  via: "session" | "token";
}


export type MotivoNaoEncaminhavel =
  | "apagada"
  | "midia_aguardando"
  | "midia_falhou"
  | "midia_indisponivel"
  | "sem_conteudo";

export function motivoParaNaoEncaminhar(source: MensagemDeOrigem): MotivoNaoEncaminhavel | null {
  if (source.revoked_at) return "apagada";


  if (!source.body && !source.media_url && !source.media_storage_path) return "sem_conteudo";
  return null;
}


export function mensagemDoMotivo(
  reason: MotivoNaoEncaminhavel,
  t: (text: string) => string,
): string {
  switch (reason) {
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


    case "midia_indisponivel":
      return t("This media can't be forwarded.");
    case "sem_conteudo":
      return t("Only text or media messages can be forwarded.");
  }
}


export function montarEntradaDeEncaminhamento(
  source: MensagemDeOrigem,
  conversationIdDestination: string,
  media: MidiaParaEncaminhar,
): SendMessageInput {
  const hasMedia = media.tipo === "copia" || media.tipo === "externa";
  const entry: SendMessageInput = {
    conversation_id: conversationIdDestination,

    type: (hasMedia ? (source.type ?? "text") : "text") as SendMessageInput["type"],
    metadata: {
      forwarded_from_message_id: source.id,
      forwarded_from_conversation_id: source.conversation_id,
    },
  };
  if (source.body) entry.body = source.body;


  if (media.tipo === "copia") {
    entry.media_storage_path = media.media_storage_path;
    if (media.media_mime) entry.media_mime = media.media_mime;
  } else if (media.tipo === "externa") {
    entry.media_url = media.media_url;
    if (media.media_mime) entry.media_mime = media.media_mime;
  }
  return entry;
}

/**
 * Lê a mensagem de origem da organização. `404` quando não existe (ou é de
 * outra organização — o filtro por `organization_id` é o que separa os …
 */
async function readSource(supabase: SB, ctx: HandlerCtx, messageId: string): Promise<MensagemDeOrigem> {
  const { data, error } = await supabase
    .from("messages")
    .select(COLUMNS_OF_SOURCE)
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


async function validateDestination(
  supabase: SB,
  ctx: HandlerCtx,
  conversationIdDestination: string,
): Promise<void> {
  const t = (text: string) => traduzir(text, ctx.idioma ?? "en");

  const { data: destination, error: errorDestination } = await supabase
    .from("conversations")
    .select("id, channel_session_id")
    .eq("id", conversationIdDestination)
    .eq("organization_id", ctx.organization_id)
    .maybeSingle();
  if (errorDestination) {
    throw new ApiError(500, "internal_error", undefined, ctx.requestId, errorDestination.message);
  }
  const row = destination as { id: string; channel_session_id: string | null } | null;
  if (!row) {
    throw new ApiError(
      422,
      "destino_invalido",
      undefined,
      ctx.requestId,
      t("Choose a destination conversation from this organization."),
    );
  }
  if (!row.channel_session_id) {
    throw new ApiError(
      422,
      "destino_sem_canal",
      undefined,
      ctx.requestId,
      t("The destination conversation has no sending channel."),
    );
  }

  const { data: session, error: errorSession } = await supabase
    .from("channel_sessions")
    .select("id, metadata")
    .eq("id", row.channel_session_id)
    .eq("organization_id", ctx.organization_id)
    .maybeSingle();
  if (errorSession) {
    throw new ApiError(500, "internal_error", undefined, ctx.requestId, errorSession.message);
  }
  if (!session) {
    throw new ApiError(
      422,
      "destino_sem_canal",
      undefined,
      ctx.requestId,
      t("The destination conversation has no sending channel."),
    );
  }
  if (canalDesativado((session as { metadata?: unknown }).metadata)) {
    throw new ApiError(
      422,
      "canal_desativado",
      undefined,
      ctx.requestId,
      t("The destination conversation's channel is turned off. Turn it back on to forward."),
    );
  }
}


export async function encaminharMensagem(
  supabase: SB,
  ctx: HandlerCtx,
  params: EncaminharParams,
): Promise<Message> {
  const t = (text: string) => traduzir(text, ctx.idioma ?? "en");
  const source = await readSource(supabase, ctx, params.messageId);

  const reason = motivoParaNaoEncaminhar(source);
  if (reason) {
    throw new ApiError(422, "nao_encaminhavel", undefined, ctx.requestId, mensagemDoMotivo(reason, t));
  }



  await validateDestination(supabase, ctx, params.conversationIdDestino);

  const media = await resolverMidiaDoEncaminhamento(source, params.conversationIdDestino);
  if (media.tipo === "aguardando" || media.tipo === "falhou" || media.tipo === "fora_da_conversa") {
    const reasonOfMedia: MotivoNaoEncaminhavel =
      media.tipo === "aguardando"
        ? "midia_aguardando"
        : media.tipo === "falhou"
          ? "midia_falhou"
          : "midia_indisponivel";
    throw new ApiError(422, "nao_encaminhavel", undefined, ctx.requestId, mensagemDoMotivo(reasonOfMedia, t));
  }

  const message = await sendMessageHandler(
    supabase,
    ctx,
    montarEntradaDeEncaminhamento(source, params.conversationIdDestino, media),
  );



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
