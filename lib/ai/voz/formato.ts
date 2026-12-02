
import { VOICE_MIME } from "@/lib/messaging/media/voice-transcode";

export type FormatoDaVoz = "mp3" | "ogg_opus";


export const SAIDA_OPUS_DA_ELEVENLABS = "opus_48000_32";


export const MIME_DA_NOTA_DE_VOZ_OPUS = VOICE_MIME;


export function formatoDaVozParaCanal(
  voiceNote: "server-convert" | "opus-only" | "none",
): FormatoDaVoz | null {
  if (voiceNote === "none") return null;
  return voiceNote === "opus-only" ? "ogg_opus" : "mp3";
}


export function extensaoDoFormato(format: FormatoDaVoz): "ogg" | "mp3" {
  return format === "ogg_opus" ? "ogg" : "mp3";
}


export function mimeDoCaminhoDeVoz(path: string): string {
  return path.toLowerCase().endsWith(".ogg") ? MIME_DA_NOTA_DE_VOZ_OPUS : "audio/mpeg";
}


export function ehContainerOgg(audio: Buffer): boolean {
  return audio.length >= 4 && audio.subarray(0, 4).toString("latin1") === "OggS";
}
