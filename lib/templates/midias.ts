import { farejarTipo as farejarLogo, type TipoDeLogo } from "@/lib/branding/logo-arquivo";

export const BUCKET_DAS_MIDIAS = "whatsapp-media";

export const MAXIMO_DE_MIDIAS = 5;

export const TAMANHO_MAXIMO_DA_MIDIA = 5 * 1024 * 1024;

export const TAMANHO_MAXIMO_DO_AUDIO = 16 * 1024 * 1024;

export type TipoDeAudio = "audio/ogg" | "audio/mpeg" | "audio/aac" | "audio/amr" | "audio/wav";

export type TipoDeMidia = TipoDeLogo | TipoDeAudio;

export interface MidiaDeTemplate {
  storage_path: string;
  media_mime: string;
  media_size_bytes: number;
}

const EXTENSION_OF: Record<TipoDeMidia, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "audio/ogg": "ogg",
  "audio/mpeg": "mp3",
  "audio/aac": "aac",
  "audio/amr": "amr",
  "audio/wav": "wav",
};

const MIME_OF_EXTENSION: Record<string, TipoDeMidia> = {
  png: "image/png",
  jpg: "image/jpeg",
  ogg: "audio/ogg",
  mp3: "audio/mpeg",
  aac: "audio/aac",
  amr: "audio/amr",
  wav: "audio/wav",
};

const SHAPE_OF_FILE = new RegExp(
  `^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\\.(${Object.values(
    EXTENSION_OF,
  ).join("|")})$`,
);

const BYTES_TO_DETECT = 64;

const OGG = [0x4f, 0x67, 0x67, 0x53] as const;
const AMR = [0x23, 0x21, 0x41, 0x4d, 0x52] as const;
const RIFF = [0x52, 0x49, 0x46, 0x46] as const;
const WAVE = [0x57, 0x41, 0x56, 0x45] as const;
const ID3 = [0x49, 0x44, 0x33] as const;

function startsWithLocal(bytes: Uint8Array, subscription: readonly number[]): boolean {
  if (bytes.length < subscription.length) return false;
  return subscription.every((b, i) => bytes[i] === b);
}

function detectAudio(bytes: Uint8Array): TipoDeAudio | null {
  const window = bytes.subarray(0, BYTES_TO_DETECT);
  if (startsWithLocal(window, OGG)) return "audio/ogg";
  if (startsWithLocal(window, AMR)) return "audio/amr";
  if (startsWithLocal(window, RIFF) && startsWithLocal(window.subarray(8), WAVE)) return "audio/wav";
  if (startsWithLocal(window, ID3)) return "audio/mpeg";
  if (window.length >= 3) {
    const b0 = window[0]!;
    const b1 = window[1]!;
    const b2 = window[2]!;
    // MPEG audio (ACM/IEEE): 11 bits de sync + layer != 0 + bitrate != 1111.
    if (b0 === 0xff && (b1 & 0xe0) === 0xe0 && ((b1 >> 1) & 0x03) !== 0 && (b2 & 0xf0) !== 0xf0) {
      return "audio/mpeg";
    }
    if (b0 === 0xff && (b1 & 0xf6) === 0xf0 && (b2 & 0xf0) !== 0xf0) return "audio/aac";
  }
  return null;
}

export function farejarTipoDeMidia(bytes: Uint8Array): TipoDeMidia | null {
  return farejarLogo(bytes) ?? detectAudio(bytes);
}

export function extensaoDaMidia(type: TipoDeMidia): string {
  return EXTENSION_OF[type];
}

export function tetoDaMidia(typeLocal: TipoDeMidia): number {
  return typeLocal.startsWith("audio/") ? TAMANHO_MAXIMO_DO_AUDIO : TAMANHO_MAXIMO_DA_MIDIA;
}

export function prefixoDoTemplate(orgId: string, templateId: string): string {
  return `${orgId}/templates/${templateId}/`;
}

export function midiaPertenceAoTemplate(
  path: string,
  orgId: string,
  templateId: string,
): boolean {
  const prefix = prefixoDoTemplate(orgId, templateId);
  return path.startsWith(prefix) && SHAPE_OF_FILE.test(path.slice(prefix.length));
}

export function mimeDaMidia(pathLocal: string): TipoDeMidia {
  const extension = pathLocal.split(".").pop()?.toLowerCase() ?? "";
  return MIME_OF_EXTENSION[extension] ?? "image/jpeg";
}

export function ehMidiaDeAudio(media: { storage_path: string }): boolean {
  return mimeDaMidia(media.storage_path).startsWith("audio/");
}

export function midiaDeAudioDe(
  mediaLocal: readonly { storage_path: string }[] | null | undefined,
): MidiaDeTemplate | undefined {
  return (mediaLocal ?? []).find(ehMidiaDeAudio) as MidiaDeTemplate | undefined;
}

export function conferirMidias(
  current: readonly MidiaDeTemplate[],
  newLocal: readonly MidiaDeTemplate[],
): { ok: true; mantidas: MidiaDeTemplate[]; removidas: string[] } | { ok: false } {
  if (newLocal.length > MAXIMO_DE_MIDIAS) return { ok: false };
  const paths = newLocal.map((m) => m.storage_path);
  if (new Set(paths).size !== paths.length) return { ok: false };
  if (paths.some((c) => !current.some((a) => a.storage_path === c))) return { ok: false };
  return {
    ok: true,
    mantidas: paths.flatMap((c) => current.filter((a) => a.storage_path === c)),
    removidas: current.filter((a) => !paths.includes(a.storage_path)).map((a) => a.storage_path),
  };
}
