
import { ehMidiaDeAudio, type MidiaDeTemplate } from "@/lib/templates/midias";


export const QUICK_REPLY_CONTENTS = ["texto", "imagem", "audio"] as const;
export type QuickReplyContent = (typeof QUICK_REPLY_CONTENTS)[number];


export const QUICK_REPLY_TYPES = [
  "texto",
  "imagem",
  "audio",
  "texto+imagem",
  "texto+audio",
  "imagem+audio",
  "texto+imagem+audio",
] as const;
export type QuickReplyType = (typeof QUICK_REPLY_TYPES)[number];


export interface ResolvedQuickReplyContent {
  texto?: string | null;
  imagens: number;
  audios: number;
}


export type QuickReplyRead =
  | {
      ok: true;
      tipo: QuickReplyType;
      conteudos: readonly QuickReplyContent[];

      texto: string;
      imagens: number;
      audios: number;
    }
  | { ok: false; motivo: string };


export const QUICK_REPLY_NO_CONTENT_REASON =
  "The quick reply has no content: write a text, choose an image or an audio.";
export const QUICK_REPLY_TOO_MANY_AUDIO_FILES_REASON =
  "A quick reply carries at most one audio. The rest goes as text or image.";


function typeOfContents(
  hasText: boolean,
  images: number,
  audio: number,
): QuickReplyType | null {
  if (hasText) {
    if (images > 0) return audio > 0 ? "texto+imagem+audio" : "texto+imagem";
    return audio > 0 ? "texto+audio" : "texto";
  }
  if (images > 0) return audio > 0 ? "imagem+audio" : "imagem";
  return audio > 0 ? "audio" : null;
}


export function readQuickReply(content: ResolvedQuickReplyContent): QuickReplyRead {
  const text = content.texto ?? "";
  const images = Math.max(0, content.imagens);
  const audio = Math.max(0, content.audios);
  const hasText = text.trim() !== "";
  const type = typeOfContents(hasText, images, audio);

  if (type === null) return { ok: false, motivo: QUICK_REPLY_NO_CONTENT_REASON };
  if (audio > 1) return { ok: false, motivo: QUICK_REPLY_TOO_MANY_AUDIO_FILES_REASON };

  const contents: QuickReplyContent[] = [];
  if (hasText) contents.push("texto");
  if (images > 0) contents.push("imagem");
  if (audio > 0) contents.push("audio");

  return { ok: true, tipo: type, conteudos: contents, texto: text, imagens: images, audios: audio };
}


export function quickReplyContent(feature: {
  body?: string | null;
  midias?: readonly MidiaDeTemplate[] | null;
}): ResolvedQuickReplyContent {
  const media = feature.midias ?? [];
  const audio = media.filter(ehMidiaDeAudio).length;
  return {
    texto: feature.body ?? "",
    imagens: media.length - audio,
    audios: audio,
  };
}


export function readSavedQuickReply(feature: {
  body?: string | null;
  midias?: readonly MidiaDeTemplate[] | null;
}): QuickReplyRead {
  return readQuickReply(quickReplyContent(feature));
}
