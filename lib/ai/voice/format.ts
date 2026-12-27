
import { VOICE_MIME } from "@/lib/messaging/media/voice-transcode";

export type VoiceFormat = "mp3" | "ogg_opus";


export const ELEVENLABS_OPUS_OUTPUT = "opus_48000_32";


export const OPUS_VOICE_NOTE_MIME = VOICE_MIME;


export function voiceFormatForChannel(
  voiceNote: "server-convert" | "opus-only" | "none",
): VoiceFormat | null {
  if (voiceNote === "none") return null;
  return voiceNote === "opus-only" ? "ogg_opus" : "mp3";
}


export function formatExtension(format: VoiceFormat): "ogg" | "mp3" {
  return format === "ogg_opus" ? "ogg" : "mp3";
}


export function mimeFromVoicePath(path: string): string {
  return path.toLowerCase().endsWith(".ogg") ? OPUS_VOICE_NOTE_MIME : "audio/mpeg";
}


export function isOggContainer(audio: Buffer): boolean {
  return audio.length >= 4 && audio.subarray(0, 4).toString("latin1") === "OggS";
}
