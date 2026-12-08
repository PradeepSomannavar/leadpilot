import { sniffType as farejarLogo, type LogoType } from "@/lib/branding/logo-arquivo";

export const MEDIA_BUCKET = "whatsapp-media";

export const MAX_MEDIA = 5;

export const MAX_MEDIA_SIZE = 5 * 1024 * 1024;

export const MAX_AUDIO_SIZE = 16 * 1024 * 1024;

export type AudioType = "audio/ogg" | "audio/mpeg" | "audio/aac" | "audio/amr" | "audio/wav";

export type MediaType = LogoType | AudioType;

export interface TemplateMedia {
  storage_path: string;
  media_mime: string;
  media_size_bytes: number;
}

const EXTENSION_OF: Record<MediaType, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "audio/ogg": "ogg",
  "audio/mpeg": "mp3",
  "audio/aac": "aac",
  "audio/amr": "amr",
  "audio/wav": "wav",
};

const MIME_OF_EXTENSION: Record<string, MediaType> = {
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

function detectAudio(bytes: Uint8Array): AudioType | null {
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

export function sniffMediaType(bytes: Uint8Array): MediaType | null {
  return farejarLogo(bytes) ?? detectAudio(bytes);
}

export function mediaExtension(type: MediaType): string {
  return EXTENSION_OF[type];
}

export function mediaCap(typeLocal: MediaType): number {
  return typeLocal.startsWith("audio/") ? MAX_AUDIO_SIZE : MAX_MEDIA_SIZE;
}

export function templatePrefix(orgId: string, templateId: string): string {
  return `${orgId}/templates/${templateId}/`;
}

export function doesMediaBelongToTemplate(
  path: string,
  orgId: string,
  templateId: string,
): boolean {
  const prefix = templatePrefix(orgId, templateId);
  return path.startsWith(prefix) && SHAPE_OF_FILE.test(path.slice(prefix.length));
}

export function mediaMime(pathLocal: string): MediaType {
  const extension = pathLocal.split(".").pop()?.toLowerCase() ?? "";
  return MIME_OF_EXTENSION[extension] ?? "image/jpeg";
}

export function isAudioMedia(media: { storage_path: string }): boolean {
  return mediaMime(media.storage_path).startsWith("audio/");
}

export function audioMediaFrom(
  mediaLocal: readonly { storage_path: string }[] | null | undefined,
): TemplateMedia | undefined {
  return (mediaLocal ?? []).find(isAudioMedia) as TemplateMedia | undefined;
}

export function checkMedia(
  current: readonly TemplateMedia[],
  newLocal: readonly TemplateMedia[],
): { ok: true; mantidas: TemplateMedia[]; removidas: string[] } | { ok: false } {
  if (newLocal.length > MAX_MEDIA) return { ok: false };
  const paths = newLocal.map((m) => m.storage_path);
  if (new Set(paths).size !== paths.length) return { ok: false };
  if (paths.some((c) => !current.some((a) => a.storage_path === c))) return { ok: false };
  return {
    ok: true,
    mantidas: paths.flatMap((c) => current.filter((a) => a.storage_path === c)),
    removidas: current.filter((a) => !paths.includes(a.storage_path)).map((a) => a.storage_path),
  };
}
