/** Validação do upload outbound (Onda 2). Allowlist por categoria + cap 50MB. */
import { MAX_MEDIA_BYTES } from "@/lib/messaging/media/types";

export type MessageKind = "image" | "video" | "audio" | "document";

/** Leitura por service role: a organização vem da autorização no backend. */
export function isMediaPathInOrganization(path: string, orgId: string): boolean {
  const segments = path.split("/");
  if (segments.length < 2 || segments[0] !== orgId) return false;
  if (/[%\\?#\p{Cc}]/u.test(path) || path.endsWith(" ")) return false;
  return segments.every((segment) => segment !== "" && segment !== "." && segment !== "..");
}


export function isMediaPathOwnedBy(path: string, orgId: string, conversationId: string): boolean {
  const prefix = `${orgId}/${conversationId}/`;
  if (!path.startsWith(prefix)) return false;

  // se o Storage resolver o `..`, aponta para o arquivo de outra conversa ou organização. …
  const rest = path.slice(prefix.length);
  if (rest.includes("\\")) return false;
  return rest.split("/").every((s) => s !== "" && s !== "." && s !== "..");
}


export function isLeadAttachmentPathOwnedBy(path: string, orgId: string, leadId: string): boolean {
  return isMediaPathOwnedBy(path, orgId, `leads/${leadId}`);
}

/**
 * A allowlist de documentos do upload outbound — exportada porque o bucket do
 * material da empresa (#4129) promete a MESMA lista, e um teste de invariante …
 */
export const DOCUMENT_MIMES = new Set([
  "application/pdf",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.ms-powerpoint",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  "text/plain",
  "text/csv",
  "application/zip",
  "application/xml",
  "text/xml",
]);


export function kindFromMime(mime: string): MessageKind | null {
  const base = (mime || "").split(";")[0]!.trim().toLowerCase();
  if (base.startsWith("image/")) return "image";
  if (base.startsWith("video/")) return "video";
  if (base.startsWith("audio/")) return "audio";
  if (DOCUMENT_MIMES.has(base)) return "document";
  return null;
}

type Ok = { ok: true; kind: MessageKind };
type Fail = { ok: false; code: "unsupported_media_type" | "payload_too_large" | "validation_failed"; message: string };

export function validateOutboundMedia(mime: string, sizeBytes: number): Ok | Fail {
  if (!sizeBytes || sizeBytes <= 0) {
    return { ok: false, code: "validation_failed", message: "Empty file." };
  }
  if (sizeBytes > MAX_MEDIA_BYTES) {
    return { ok: false, code: "payload_too_large", message: "File over 50MB." };
  }
  const kind = kindFromMime(mime);
  if (kind) return { ok: true, kind };
  return { ok: false, code: "unsupported_media_type", message: "File type not supported." };
}
