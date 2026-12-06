/** Os SONS dos avisos da Central, escolhidos pela organização. */
import { isStageNotice } from "@/lib/leads/aviso-de-etapa";

import type { SoundId } from "./sounds";

export const SOUNDS_BUCKET = "org-sounds";

export const SOUND_TYPES = ["venda", "pessoa"] as const;
export type SoundType = (typeof SOUND_TYPES)[number];


export const MAX_SOUND_SIZE = 1024 * 1024;

export const ACCEPTED_AUDIO_TYPES = ["audio/mpeg", "audio/ogg", "audio/wav"] as const;
export type AudioType = (typeof ACCEPTED_AUDIO_TYPES)[number];

/** O bipe do produto quando a organização não escolheu um arquivo. */
export const DEFAULT_SOUND: Record<SoundType, SoundId> = { venda: "success", pessoa: "attention" };

/**
 * O tipo REAL do arquivo, pelos primeiros bytes — nunca pela extensão nem pelo
 * `Content-Type` que o navegador declarou (os dois são do cliente).
 */
export function sniffAudio(bytes: Uint8Array): AudioType | null {
  const ascii = (start: number, end: number) => String.fromCharCode(...bytes.slice(start, end));
  if (bytes.length < 12) return null;
  if (ascii(0, 3) === "ID3") return "audio/mpeg";

  if (bytes[0] === 0xff && (bytes[1]! & 0xe0) === 0xe0) return "audio/mpeg";
  if (ascii(0, 4) === "OggS") return "audio/ogg";
  if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WAVE") return "audio/wav";
  return null;
}

export function audioExtension(type: AudioType): string {
  return type === "audio/mpeg" ? "mp3" : type === "audio/ogg" ? "ogg" : "wav";
}


export function noticeSound(notice: { kind: string; ref_kind: string | null; title?: string | null }): SoundType | null {
  if (notice.kind === "handoff") return "pessoa";


  if (notice.kind === "proposta_pronta_para_revisao") return "pessoa";
  if (isStageNotice(notice)) return "venda";


  if (notice.kind === "other" && notice.ref_kind === "ai_provider_credential") return "pessoa";
  return null;
}


export function newSounds(
  seen: ReadonlySet<string> | null,
  notices: ReadonlyArray<{ id: string; kind: string; ref_kind: string | null; title?: string | null }>,
): SoundType[] {
  if (seen === null) return [];
  const types = new Set<SoundType>();
  for (const a of notices) {
    if (seen.has(a.id)) continue;
    const sound = noticeSound(a);
    if (sound) types.add(sound);
  }
  return [...types];
}
