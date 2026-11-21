/** O FORMATO DA NOTA DE VOZ DO AGENTE — decidido pelo canal, não pelo gosto. */
import { VOICE_MIME } from "@/lib/messaging/media/voice-transcode";

export type FormatoDaVoz = "mp3" | "ogg_opus";

/** O `output_format` da ElevenLabs para a nota de voz em opus — 32 kbps basta para fala. */
export const SAIDA_OPUS_DA_ELEVENLABS = "opus_48000_32";

/** O Content-Type com que a nota de voz em opus é guardada e servida ao canal. */
export const MIME_DA_NOTA_DE_VOZ_OPUS = VOICE_MIME;

/**
 * O formato que o canal da conversa entrega como nota de voz — ou `null` quando
 * o canal não entrega nota de voz nossa (`voiceNote: "none"`, as redes sociais).
 */
export function formatoDaVozParaCanal(
  voiceNote: "server-convert" | "opus-only" | "none",
): FormatoDaVoz | null {
  if (voiceNote === "none") return null;
  return voiceNote === "opus-only" ? "ogg_opus" : "mp3";
}

/** A extensão do arquivo guardado — e a única coisa que diz o formato num retry. */
export function extensaoDoFormato(formato: FormatoDaVoz): "ogg" | "mp3" {
  return formato === "ogg_opus" ? "ogg" : "mp3";
}

/** O Content-Type de uma nota de voz JÁ guardada, lido do caminho. */
export function mimeDoCaminhoDeVoz(caminho: string): string {
  return caminho.toLowerCase().endsWith(".ogg") ? MIME_DA_NOTA_DE_VOZ_OPUS : "audio/mpeg";
}

/** Os 4 primeiros bytes de todo arquivo OGG. */
export function ehContainerOgg(audio: Buffer): boolean {
  return audio.length >= 4 && audio.subarray(0, 4).toString("latin1") === "OggS";
}
