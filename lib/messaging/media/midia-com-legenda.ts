
import { kindFromMime } from "./upload-validation";


export type TipoDeMidiaComLegenda = "image" | "video" | "audio" | "document";

export type ClassificacaoDeMidia =
  | { ok: true; type: TipoDeMidiaComLegenda; mime: string }
  | { ok: false; motivo: string };


const MIME_BY_EXTENSION: Record<string, string> = {

  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  gif: "image/gif",


  mp4: "video/mp4",
  "3gp": "video/3gpp",
  mov: "video/quicktime",


  ogg: "audio/ogg",
  opus: "audio/ogg",
  mp3: "audio/mpeg",
  m4a: "audio/mp4",
  aac: "audio/aac",
  amr: "audio/amr",
  wav: "audio/wav",


  pdf: "application/pdf",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xls: "application/vnd.ms-excel",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ppt: "application/vnd.ms-powerpoint",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  txt: "text/plain",
  csv: "text/csv",
  zip: "application/zip",
};


function extensionOfUrl(url: string): string | null {
  let path: string;
  try {
    path = new URL(url).pathname;
  } catch {
    return null;
  }
  const last = path.split("/").pop() ?? "";
  const point = last.lastIndexOf(".");
  if (point < 0) return null;
  const external = last.slice(point + 1).toLowerCase();
  return external.length > 0 ? external : null;
}


export function classificarMidiaComLegenda(
  url: string,
  mime?: string | null,
): ClassificacaoDeMidia {
  const declared = (mime ?? "").split(";")[0]!.trim().toLowerCase();
  const ofUrl = extensionOfUrl(url);
  const effective = declared || (ofUrl ? (MIME_BY_EXTENSION[ofUrl] ?? "") : "");
  if (!effective) {
    return {
      ok: false,
      motivo:
        "The step's media needs an identifiable type: an image (jpg, png, webp, gif), a video (mp4, 3gp, mov), an audio (ogg, mp3, m4a…) or a document with a known extension (PDF, docx, xlsx, zip…) — without a recognized extension and without a declared MIME it's impossible to know what the file is, and it isn't sent.",
    };
  }
  const kind = kindFromMime(effective);
  // `kind` já cobre imagem, vídeo, áudio e os documentos da allowlist.
  if (kind) return { ok: true, type: kind, mime: effective };
  // Tipo declarado que a allowlist do upload não nomeia: ainda é um arquivo, e

  return { ok: true, type: "document", mime: effective };
}
