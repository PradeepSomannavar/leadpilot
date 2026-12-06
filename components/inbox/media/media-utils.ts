import { extFromMime } from "@/lib/messaging/media/types";
import { originalMessageFilename } from "@/lib/messaging/media/nome-de-arquivo";

export function mediaSrc(messageId: string): string {
  return `/api/v1/messages/${messageId}/media`;
}

export function mediaDownloadSrc(messageId: string): string {
  return `${mediaSrc(messageId)}?baixar=1`;
}

export function nomeOriginalDoDocumento(metadata: unknown): string | null {
  return originalMessageFilename(metadata);
}

export function formatBytes(bytes: number | null | undefined): string {
  if (!bytes || bytes <= 0) return "—";
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toLocaleString("pt-BR", { maximumFractionDigits: 1, minimumFractionDigits: 1 })} KB`;
  const mb = kb / 1024;
  return `${mb.toLocaleString("pt-BR", { maximumFractionDigits: 1, minimumFractionDigits: 1 })} MB`;
}

export function extensaoDoDocumento(
  mime: string | null,
  storagePath: string | null,
): string | null {
  const ext = storagePath?.split(".").pop()?.toLowerCase();
  if (ext && ext !== "bin") return ext.toUpperCase();
  const byMime = extFromMime(mime ?? "");
  return byMime === "bin" ? null : byMime.toUpperCase();
}

export function mediaFileLabel(
  mime: string | null,
  storagePath: string | null,
  fileName?: string | null,
): string {
  const name = fileName?.trim();
  if (name) return name;
  return extensaoDoDocumento(mime, storagePath) ?? "File";
}
