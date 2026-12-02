/** Os SONS dos avisos da Central, escolhidos pela organização. */
import { ehAvisoDeEtapa } from "@/lib/leads/aviso-de-etapa";

import type { SoundId } from "./sounds";

export const BUCKET_DOS_SONS = "org-sounds";

export const TIPOS_DE_SOM = ["venda", "pessoa"] as const;
export type TipoDeSom = (typeof TIPOS_DE_SOM)[number];


export const TAMANHO_MAXIMO_DO_SOM = 1024 * 1024;

export const TIPOS_DE_AUDIO_ACEITOS = ["audio/mpeg", "audio/ogg", "audio/wav"] as const;
export type TipoDeAudio = (typeof TIPOS_DE_AUDIO_ACEITOS)[number];

/** O bipe do produto quando a organização não escolheu um arquivo. */
export const SOM_PADRAO: Record<TipoDeSom, SoundId> = { venda: "success", pessoa: "attention" };

/**
 * O tipo REAL do arquivo, pelos primeiros bytes — nunca pela extensão nem pelo
 * `Content-Type` que o navegador declarou (os dois são do cliente).
 */
export function farejarAudio(bytes: Uint8Array): TipoDeAudio | null {
  const ascii = (start: number, end: number) => String.fromCharCode(...bytes.slice(start, end));
  if (bytes.length < 12) return null;
  if (ascii(0, 3) === "ID3") return "audio/mpeg";

  if (bytes[0] === 0xff && (bytes[1]! & 0xe0) === 0xe0) return "audio/mpeg";
  if (ascii(0, 4) === "OggS") return "audio/ogg";
  if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WAVE") return "audio/wav";
  return null;
}

export function extensaoDoAudio(type: TipoDeAudio): string {
  return type === "audio/mpeg" ? "mp3" : type === "audio/ogg" ? "ogg" : "wav";
}


export function somDoAviso(notice: { kind: string; ref_kind: string | null; title?: string | null }): TipoDeSom | null {
  if (notice.kind === "handoff") return "pessoa";


  if (notice.kind === "proposta_pronta_para_revisao") return "pessoa";
  if (ehAvisoDeEtapa(notice)) return "venda";


  if (notice.kind === "other" && notice.ref_kind === "ai_provider_credential") return "pessoa";
  return null;
}


export function sonsNovos(
  seen: ReadonlySet<string> | null,
  notices: ReadonlyArray<{ id: string; kind: string; ref_kind: string | null; title?: string | null }>,
): TipoDeSom[] {
  if (seen === null) return [];
  const types = new Set<TipoDeSom>();
  for (const a of notices) {
    if (seen.has(a.id)) continue;
    const sound = somDoAviso(a);
    if (sound) types.add(sound);
  }
  return [...types];
}
