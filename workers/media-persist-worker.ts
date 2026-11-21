/**
 * Consome `media.persist_requested`: baixa o binário da mídia (MediaSource
 * WAHA) e persiste no bucket privado `whatsapp-media`, preenchendo …
 */
import type { EventRow, HandlerResult } from "@/lib/event-log/dispatcher";
import {
  CHANNEL_SESSION_REF_COLUMNS,
  DEFAULT_CHANNEL_PROVIDER,
  getAdapter,
  resolveSessionRef,
  type ChannelProvider,
  type ChannelSessionRef,
} from "@/lib/channels";
import { getRequestPool } from "@/lib/agent-engine/db/request-pool";
import { env } from "@/lib/env";
import {
  adiarSemLeitorLigado,
  CHAVE_ADIADA,
  haLeitorDaDescricao,
  MOTIVO_SEM_LEITOR,
} from "@/lib/messaging/media/leitura-adiada";
import { storagePathFor } from "@/lib/messaging/media/types";
import { MENSAGEM_REDIGIDA } from "@/lib/lgpd/cascata";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";

export const MEDIA_PERSIST_CONSUMER_KEY = "media_persist_v1";
// Espelha MAX_ATTEMPTS de lib/event-log/drain.ts (não exportado de lá).
const DRAIN_MAX_ATTEMPTS = 5;

interface MessageMediaRow {
  channel_session_id: string;
  id: string;
  organization_id: string;
  conversation_id: string;
  type: string;
  media_url: string | null;
  media_mime: string | null;
  media_storage_path: string | null;
  metadata: Record<string, unknown> | null;
}

export async function persistMessageMedia(row: EventRow): Promise<HandlerResult> {
  const consumer_key = MEDIA_PERSIST_CONSUMER_KEY;
  const messageId = (row.payload.message_id as string | undefined) ?? row.entity_id;
  if (!messageId) return { consumer_key, status: "skipped", detail: "no message_id" };

  const admin = createAdminClient();
  const { data, error } = await admin
    .from("messages")
    // `channel_session_id` entra no select porque é ele que resolve QUEM baixa.
    // Sem a coluna, o worker não tem como pedir o adapter e voltaria a
    // depender de uma função fixa de um canal só.
    .select(
      "id, organization_id, conversation_id, channel_session_id, type, media_url, media_mime, media_storage_path, metadata",
    )
    .eq("id", messageId)
    .eq("organization_id", row.organization_id)
    .maybeSingle();
  if (error) return { consumer_key, status: "error", detail: error.message };

  const msg = data as MessageMediaRow | null;
  // A retenção marcou `metadata.media_status='expired'` (migration 0557):
  if (msg?.metadata?.media_status === "expired") {
    return { consumer_key, status: "skipped", detail: "expired by retention" };
  }
  if (!msg?.media_url) return { consumer_key, status: "skipped", detail: "no media_url" };
  if (msg.media_storage_path) return { consumer_key, status: "skipped", detail: "already stored" };

  // `derivacao` é o item 2 da #2171: todo desfecho TERMINAL da derivação
  // grava `media_derived_status` junto do motivo, para a coluna nunca ficar …
  const markStatus = async (
    media_status: "stored" | "failed",
    patch: Record<string, unknown> = {},
    derivacao: { status: "failed" | "skipped"; motivo: string; adiada?: true } | null = null,
  ): Promise<boolean> => {
    const metadata = {
      ...(msg.metadata ?? {}),
      media_status,
      ...(derivacao ? { media_derived_motivo: derivacao.motivo } : {}),
      ...(derivacao?.adiada ? { [CHAVE_ADIADA]: "sem_leitor" } : {}),
    };
    const { data: gravadas, error: updErr } = await admin
      .from("messages")
      .update({
        metadata,
        ...(derivacao ? { media_derived_status: derivacao.status } : {}),
        ...patch,
      })
      .eq("id", msg.id)
      .eq("organization_id", msg.organization_id)
      .filter("body", "isdistinct", MENSAGEM_REDIGIDA)
      .select("id");
    if (updErr) throw new Error(`message update failed: ${updErr.message}`);
    return (gravadas?.length ?? 0) > 0;
  };

  const isLastAttempt = row.attempts >= DRAIN_MAX_ATTEMPTS - 1;

  let media;
  try {
    // Pelo ADAPTER, não por uma função fixa. Antes esta linha era
    // `fetchWahaMedia(...)` direto:
    const { data: sessao, error: sessionErr } = await admin
      .from("channel_sessions")
      .select(`provider, ${CHANNEL_SESSION_REF_COLUMNS}`)
      .eq("organization_id", msg.organization_id)
      .eq("id", msg.channel_session_id)
      .maybeSingle();
    // Leitura que falhou não prova ausência de suporte a mídia. O catch mantém
    // as tentativas do dreno e só marca failed quando elas se esgotam.
    if (sessionErr) throw new Error(`session lookup failed: ${sessionErr.message}`);

    const adapter = getAdapter(
      ((sessao?.provider as string) ?? DEFAULT_CHANNEL_PROVIDER) as ChannelProvider,
    );
    const sessionRef = sessao ? resolveSessionRef(sessao as unknown as ChannelSessionRef) : null;
    if (!adapter.fetchInboundMedia || !sessionRef) {
      // Canal que não sabe baixar não é erro: é o estado normal de um canal sem
      // mídia de entrada.
      const { error: updCanal } = await admin
        .from("messages")
        .update({
          media_derived_status: "skipped",
          metadata: {
            ...(msg.metadata ?? {}),
            media_derived_motivo:
              "this conversation's channel doesn't expose incoming media download, so the bytes will never reach Storage",
          },
        })
        .eq("id", msg.id)
        .eq("organization_id", msg.organization_id)
        // Mesma guarda LGPD do `markStatus`: esta metadata também é a foto lida.
        .filter("body", "isdistinct", MENSAGEM_REDIGIDA);
      if (updCanal) throw new Error(`message update failed: ${updCanal.message}`);
      return { consumer_key, status: "skipped", detail: "canal_sem_midia_de_entrada" };
    }

    media = await adapter.fetchInboundMedia({
      organizationId: msg.organization_id,
      sessionRef,
      url: msg.media_url,
      hintMime: msg.media_mime,
    });
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    if (isLastAttempt) {
      logger.error("[media-persist] download failed permanently", { message_id: msg.id, detail });
      await markStatus("failed", {}, {
        status: "failed",
        motivo: `I couldn't download the media on every attempt: ${detail}`,
      });
    }
    return { consumer_key, status: "error", detail };
  }

  const path = storagePathFor(msg.organization_id, msg.conversation_id, msg.id, media.mime);
  const { error: uploadErr } = await admin.storage
    .from("whatsapp-media")
    .upload(path, media.buffer, { contentType: media.mime, upsert: true });
  if (uploadErr) {
    if (isLastAttempt) {
      logger.error("[media-persist] upload failed permanently", {
        message_id: msg.id,
        detail: uploadErr.message,
      });
      await markStatus("failed", {}, {
        status: "failed",
        motivo: `I couldn't save the media to Storage on every attempt: ${uploadErr.message}`,
      });
    }
    return { consumer_key, status: "error", detail: uploadErr.message };
  }

  const gravada = await markStatus("stored", {
    media_storage_path: path,
    media_size_bytes: media.buffer.byteLength,
    media_mime: media.mime,
  });
  if (!gravada) {
    // A mensagem foi anonimizada enquanto a mídia descia. A cascata já apagou
    // do bucket o que existia quando ela rodou;
    const { error: rmErr } = await admin.storage.from("whatsapp-media").remove([path]);
    if (rmErr) {
      logger.error("[media-persist] mensagem anonimizada durante a persistência; remoção do objeto falhou", {
        message_id: msg.id,
        organization_id: msg.organization_id,
        detail: rmErr.message,
      });
    }
    return { consumer_key, status: "skipped", detail: "message_redacted" };
  }

  // Grupo nunca é derivado: a IA não serve grupos, e derivar custaria visão/
  // transcrição PAGA sem consumidor nenhum do outro lado — ninguém leria "o …
  const { data: conv, error: convErr } = await admin
    .from("conversations")
    .select("is_group")
    .eq("id", msg.conversation_id)
    .eq("organization_id", msg.organization_id)
    .maybeSingle();
  if (convErr) {
    // Fecha FECHADO, não aberto: sem saber se a conversa é de grupo, o erro
    // caro é pedir uma derivação PAGA (visão/transcrição) por engano numa …
    logger.warn("[media-persist] leitura de conversations.is_group falhou — derivação NÃO pedida", {
      organization_id: msg.organization_id,
      conversation_id: msg.conversation_id,
      detail: convErr.message,
    });
    await markStatus("stored", {}, {
      status: "failed",
      motivo: `I couldn't check whether the conversation is a group, so the derivation wasn't requested: ${convErr.message}`,
    });
    return { consumer_key, status: "ok" };
  }
  const isGroup = Boolean((conv as { is_group?: boolean | null } | null)?.is_group);

  // Histórico importado (#999) é guardado para análise de atendimento depois:
  const historicoImportado = msg.metadata?.historico_importado === "true";

  // FOTO SÓ PASSA PELA VISÃO QUANDO ALGUÉM DA EMPRESA VAI LER A DESCRIÇÃO
  // (`MEDIA_VISION_WITHOUT_READER=defer`, o padrão;
  if (!isGroup && !historicoImportado && msg.type === "image" && (await semLeitor(msg))) {
    try {
      const gravou = await markStatus("stored", {}, { status: "skipped", motivo: MOTIVO_SEM_LEITOR, adiada: true });
      return gravou
        ? { consumer_key, status: "ok", detail: "leitura_adiada_sem_leitor" }
        : { consumer_key, status: "skipped", detail: "message_redacted" };
    } catch (err) {
      logger.warn("[media-persist] não consegui adiar a leitura da foto — pedindo a derivação", {
        message_id: msg.id,
        detail: String(err).slice(0, 160),
      });
    }
  }

  if (!isGroup && !historicoImportado) {
    // Dispara a derivação textual (Onda 3) — fire-and-forget, mesmo padrão do
    // resto do repo: falha de emit não reverte a persistência já concluída.
    const { error: emitErr } = await admin.rpc("emit_event" as never, {
      p_event_type: "media.derive_requested",
      p_entity_kind: "message",
      p_entity_id: msg.id,
      p_payload: { message_id: msg.id },
      p_metadata: { source: "media_persist" },
      p_organization_id: msg.organization_id,
    } as never);
    if (emitErr) {
      logger.warn("[media-persist] emit_event failed (non-blocking)", { message_id: msg.id, detail: emitErr.message });
      // O evento NÃO saiu: ninguém vai pedir a derivação, e deixar a coluna
      // nula aqui é o mesmo silêncio do resto da #2171.
      await markStatus("stored", {}, {
        status: "failed",
        motivo: `I couldn't request the media's text derivation: ${emitErr.message}`,
      });
    }
  }

  return { consumer_key, status: "ok" };
}

/** A empresa NÃO tem quem leia a descrição? Knob desligado ou dúvida = tem (deriva). */
async function semLeitor(msg: MessageMediaRow): Promise<boolean> {
  if (!adiarSemLeitorLigado(env.MEDIA_VISION_WITHOUT_READER)) return false;
  try {
    return !(await haLeitorDaDescricao(getRequestPool(), msg.organization_id));
  } catch (err) {
    logger.warn("[media-persist] não consegui saber se a empresa lê a descrição — pedindo a derivação", {
      message_id: msg.id,
      detail: String(err).slice(0, 160),
    });
    return false;
  }
}
