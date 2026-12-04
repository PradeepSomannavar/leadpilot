"use client";
import { useT } from "@/hooks/i18n/useT";
import { DERIVACAO_TERMINADA, MARCADOR_NAO_LIDA } from "@/lib/messaging/media/derivable";
import type { Message } from "@/lib/types/messaging";

import { AudioPlayer } from "./AudioPlayer";
import { DocumentCard } from "./DocumentCard";
import { ImageMedia } from "./ImageMedia";
import { nomeOriginalDoDocumento } from "./media-utils";
import { StickerMedia } from "./StickerMedia";
import { VideoMedia } from "./VideoMedia";

const LIMIT_NOTICE_TRANSCRIBING_MS = 10 * 60_000;

export function MediaRenderer({
  message,
  agora: now,
}: {
  message: Message;
  agora: number;
}) {
  const t = useT();
  const isOutbound = message.direction === "outbound";
  switch (message.type) {
    case "image":
      return <ImageMedia messageId={message.id} alt={t("Image received")} />;
    case "sticker":
      return <StickerMedia messageId={message.id} />;
    case "audio": {
      const ready = message.media_derived_status === "ready";
      const transcription = message.media_derived_text?.trim();
      const text =
        ready && transcription && transcription !== MARCADOR_NAO_LIDA ? transcription : null;
      const finished = DERIVACAO_TERMINADA.has(message.media_derived_status ?? "");
      const pending =
        !finished &&
        (message.direction === "inbound" || message.sent_via === "external_device") &&
        now - new Date(message.created_at).getTime() < LIMIT_NOTICE_TRANSCRIBING_MS;
      return (
        <div className="flex flex-col gap-2">
          <AudioPlayer messageId={message.id} isOutbound={isOutbound} mime={message.media_mime} />
          {text ? (
            <>
              <span
                data-testid="rotulo-transcricao"
                className="text-[10px] uppercase tracking-wide opacity-70"
              >
                {t("Transcript")}
              </span>
              <p
                data-testid="transcricao-de-audio"
                className="text-sm leading-relaxed opacity-80"
              >
                {text}
              </p>
            </>
          ) : pending ? (
            <p
              data-testid="transcricao-de-audio-pendente"
              className="text-sm leading-relaxed opacity-60"
            >
              {t("Transcribing…")}
            </p>
          ) : null}
        </div>
      );
    }
    case "video":
      return <VideoMedia messageId={message.id} />;
    case "contact":
      return null;
    default:
      return (
        <DocumentCard
          messageId={message.id}
          mime={message.media_mime}
          sizeBytes={message.media_size_bytes}
          storagePath={message.media_storage_path}
          isOutbound={isOutbound}
          fileName={nomeOriginalDoDocumento(message.metadata)}
        />
      );
  }
}
