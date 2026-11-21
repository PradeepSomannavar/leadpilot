/**
 * A MÍDIA QUE ACOMPANHA LEGENDA nos passos automáticos (ação `send_whatsapp_message`
 * das automações e passo de mensagem do follow-up).
 */
import { kindFromMime } from "./upload-validation";

/** O que a legenda pode acompanhar. */
export type TipoDeMidiaComLegenda = "image" | "video" | "audio" | "document";

export type ClassificacaoDeMidia =
  | { ok: true; type: TipoDeMidiaComLegenda; mime: string }
  | { ok: false; motivo: string };

/** Extensão → MIME, só o que a régua aceita. Chave minúscula, sem o ponto. */
const MIME_POR_EXTENSAO: Record<string, string> = {
  // imagem
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  gif: "image/gif",
  // vídeo — MP4 primeiro: é o formato que o WhatsApp entrega e o que a tela
  // promete. `mov` do iPhone é aceito porque é o que sai da galeria.
  mp4: "video/mp4",
  "3gp": "video/3gpp",
  mov: "video/quicktime",
  // áudio — `ogg`/`opus` é o que o WhatsApp usa como NOTA DE VOZ; os outros
  // saem pela MESMA rota de nota de voz com conversão (o transporte converte).
  ogg: "audio/ogg",
  opus: "audio/ogg",
  mp3: "audio/mpeg",
  m4a: "audio/mp4",
  aac: "audio/aac",
  amr: "audio/amr",
  wav: "audio/wav",
  // documento — a lista é a MESMA que o upload do Inbox aceita
  // (`DOCUMENT_MIMES`, em `./upload-validation.ts`):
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

/** Extensão da URL, minúscula e sem query/âncora. `null` quando não há ou a URL é inválida. */
function extensaoDaUrl(url: string): string | null {
  let caminho: string;
  try {
    caminho = new URL(url).pathname;
  } catch {
    return null;
  }
  const ultimo = caminho.split("/").pop() ?? "";
  const ponto = ultimo.lastIndexOf(".");
  if (ponto < 0) return null;
  const ext = ultimo.slice(ponto + 1).toLowerCase();
  return ext.length > 0 ? ext : null;
}

/**
 * Classifica a mídia de um passo automático. `mime` é opcional e, quando dado,
 * vence a extensão — quem declarou o tipo sabe mais que o nome do arquivo.
 */
export function classificarMidiaComLegenda(
  url: string,
  mime?: string | null,
): ClassificacaoDeMidia {
  const declarado = (mime ?? "").split(";")[0]!.trim().toLowerCase();
  const daUrl = extensaoDaUrl(url);
  const efetivo = declarado || (daUrl ? (MIME_POR_EXTENSAO[daUrl] ?? "") : "");
  if (!efetivo) {
    return {
      ok: false,
      motivo:
        "The step's media needs an identifiable type: an image (jpg, png, webp, gif), a video (mp4, 3gp, mov), an audio (ogg, mp3, m4a…) or a document with a known extension (PDF, docx, xlsx, zip…) — without a recognized extension and without a declared MIME it's impossible to know what the file is, and it isn't sent.",
    };
  }
  const kind = kindFromMime(efetivo);
  // `kind` já cobre imagem, vídeo, áudio e os documentos da allowlist.
  if (kind) return { ok: true, type: kind, mime: efetivo };
  // Tipo declarado que a allowlist do upload não nomeia: ainda é um arquivo, e
  // a entrega que não mente é `sendFile` — recusar um tipo que o operador …
  return { ok: true, type: "document", mime: efetivo };
}
