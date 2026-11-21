/** Helpers puros da renderização de mídia no inbox (Onda 1). */
import { extFromMime } from "@/lib/messaging/media/types";
import { nomeOriginalDaMensagem } from "@/lib/messaging/media/nome-de-arquivo";

export function mediaSrc(messageId: string): string {
  return `/api/v1/messages/${messageId}/media`;
}

/** Link do DOWNLOAD: a mesma rota, com `?baixar=1` (#2613). */
export function mediaDownloadSrc(messageId: string): string {
  return `${mediaSrc(messageId)}?baixar=1`;
}

/**
 * Nome ORIGINAL do documento quando a ingestão o persistiu em
 * `metadata.media_filename` (#2613).
 */
export function nomeOriginalDoDocumento(metadata: unknown): string | null {
  return nomeOriginalDaMensagem(metadata);
}

export function formatBytes(bytes: number | null | undefined): string {
  if (!bytes || bytes <= 0) return "—";
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toLocaleString("pt-BR", { maximumFractionDigits: 1, minimumFractionDigits: 1 })} KB`;
  const mb = kb / 1024;
  return `${mb.toLocaleString("pt-BR", { maximumFractionDigits: 1, minimumFractionDigits: 1 })} MB`;
}

/** A extensão do documento (`PDF`, `XLSX`), ou `null` quando não há como dizer. */
export function extensaoDoDocumento(
  mime: string | null,
  storagePath: string | null,
): string | null {
  const ext = storagePath?.split(".").pop()?.toLowerCase();
  if (ext && ext !== "bin") return ext.toUpperCase();
  const peloMime = extFromMime(mime ?? "");
  return peloMime === "bin" ? null : peloMime.toUpperCase();
}

/**
 * Rótulo do arquivo: NOME ORIGINAL quando o payload o trouxer (#2613) >
 * extensão do path ("PDF") > mapa canônico de MIME > "Arquivo".
 */
export function mediaFileLabel(
  mime: string | null,
  storagePath: string | null,
  fileName?: string | null,
): string {
  const nome = fileName?.trim();
  if (nome) return nome;
  return extensaoDoDocumento(mime, storagePath) ?? "File";
}
