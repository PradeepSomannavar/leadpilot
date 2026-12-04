
import { ehMidiaDeAudio, type MidiaDeTemplate } from "@/lib/templates/midias";


export const CONTEUDOS_DE_RESPOSTA_RAPIDA = ["texto", "imagem", "audio"] as const;
export type ConteudoDeRespostaRapida = (typeof CONTEUDOS_DE_RESPOSTA_RAPIDA)[number];


export const TIPOS_DE_RESPOSTA_RAPIDA = [
  "texto",
  "imagem",
  "audio",
  "texto+imagem",
  "texto+audio",
  "imagem+audio",
  "texto+imagem+audio",
] as const;
export type TipoDeRespostaRapida = (typeof TIPOS_DE_RESPOSTA_RAPIDA)[number];


export interface ConteudoDaRespostaRapida {
  texto?: string | null;
  imagens: number;
  audios: number;
}


export type LeituraDeRespostaRapida =
  | {
      ok: true;
      tipo: TipoDeRespostaRapida;
      conteudos: readonly ConteudoDeRespostaRapida[];

      texto: string;
      imagens: number;
      audios: number;
    }
  | { ok: false; motivo: string };


export const MOTIVO_RESPOSTA_RAPIDA_SEM_CONTEUDO =
  "The quick reply has no content: write a text, choose an image or an audio.";
export const MOTIVO_RESPOSTA_RAPIDA_AUDIOS_DEMAIS =
  "A quick reply carries at most one audio. The rest goes as text or image.";


function typeOfContents(
  hasText: boolean,
  images: number,
  audio: number,
): TipoDeRespostaRapida | null {
  if (hasText) {
    if (images > 0) return audio > 0 ? "texto+imagem+audio" : "texto+imagem";
    return audio > 0 ? "texto+audio" : "texto";
  }
  if (images > 0) return audio > 0 ? "imagem+audio" : "imagem";
  return audio > 0 ? "audio" : null;
}


export function lerRespostaRapida(content: ConteudoDaRespostaRapida): LeituraDeRespostaRapida {
  const text = content.texto ?? "";
  const images = Math.max(0, content.imagens);
  const audio = Math.max(0, content.audios);
  const hasText = text.trim() !== "";
  const type = typeOfContents(hasText, images, audio);

  if (type === null) return { ok: false, motivo: MOTIVO_RESPOSTA_RAPIDA_SEM_CONTEUDO };
  if (audio > 1) return { ok: false, motivo: MOTIVO_RESPOSTA_RAPIDA_AUDIOS_DEMAIS };

  const contents: ConteudoDeRespostaRapida[] = [];
  if (hasText) contents.push("texto");
  if (images > 0) contents.push("imagem");
  if (audio > 0) contents.push("audio");

  return { ok: true, tipo: type, conteudos: contents, texto: text, imagens: images, audios: audio };
}


export function conteudoDaRespostaRapida(feature: {
  body?: string | null;
  midias?: readonly MidiaDeTemplate[] | null;
}): ConteudoDaRespostaRapida {
  const media = feature.midias ?? [];
  const audio = media.filter(ehMidiaDeAudio).length;
  return {
    texto: feature.body ?? "",
    imagens: media.length - audio,
    audios: audio,
  };
}


export function lerRespostaRapidaGravada(feature: {
  body?: string | null;
  midias?: readonly MidiaDeTemplate[] | null;
}): LeituraDeRespostaRapida {
  return lerRespostaRapida(conteudoDaRespostaRapida(feature));
}
