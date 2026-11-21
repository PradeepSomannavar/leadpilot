/** O nome do arquivo quando o atendente clica em "Baixar". */
import { extFromMime } from "@/lib/messaging/media/types";

export interface MidiaParaBaixar {
  /** O id da mensagem. */
  id: string;
  /** `nomeOriginalDaMensagem(metadata)` — `null` quando o canal não mandou nome. */
  nomeOriginal: string | null;
  media_mime: string | null;
  media_storage_path: string | null;
  /** O instante do envio, ISO-8601. */
  sent_at: string | null;
}

function prefixoDoTipo(mime: string): string {
  if (mime.startsWith("image/")) return "foto";
  if (mime.startsWith("video/")) return "video";
  if (mime.startsWith("audio/")) return "audio";
  return "arquivo";
}

function extensao(mime: string, storagePath: string | null): string | null {
  const doPath = storagePath?.split("/").pop()?.split(".");
  const ext = doPath && doPath.length > 1 ? doPath.pop()?.toLowerCase() : undefined;
  if (ext && ext !== "bin" && /^[a-z0-9]{1,8}$/.test(ext)) return ext;
  const peloMime = extFromMime(mime);
  return peloMime && peloMime !== "bin" ? peloMime : null;
}

/** `2026-11-09-14h14` no fuso pedido; `null` se o instante ou o fuso não servirem. */
function carimbo(sentAt: string | null, fuso: string): string | null {
  if (!sentAt) return null;
  const instante = new Date(sentAt);
  if (Number.isNaN(instante.getTime())) return null;
  try {
    const partes = Object.fromEntries(
      new Intl.DateTimeFormat("en-CA", {
        timeZone: fuso,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        hourCycle: "h23",
      })
        .formatToParts(instante)
        .map((p) => [p.type, p.value]),
    ) as Record<string, string>;
    return `${partes.year}-${partes.month}-${partes.day}-${partes.hour}h${partes.minute}`;
  } catch {
    return null;
  }
}

export function nomeParaBaixar(midia: MidiaParaBaixar, fuso: string): string {
  if (midia.nomeOriginal) return midia.nomeOriginal;
  const mime = (midia.media_mime ?? "").toLowerCase();
  const partes = [prefixoDoTipo(mime), carimbo(midia.sent_at, fuso), midia.id.replace(/-/g, "").slice(0, 6)]
    .filter(Boolean)
    .join("-");
  const ext = extensao(mime, midia.media_storage_path);
  return ext ? `${partes}.${ext}` : partes;
}
