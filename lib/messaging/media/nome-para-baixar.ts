
import { extFromMime } from "@/lib/messaging/media/types";

export interface MidiaParaBaixar {

  id: string;

  nomeOriginal: string | null;
  media_mime: string | null;
  media_storage_path: string | null;

  sent_at: string | null;
}

function prefixOfType(mime: string): string {
  if (mime.startsWith("image/")) return "foto";
  if (mime.startsWith("video/")) return "video";
  if (mime.startsWith("audio/")) return "audio";
  return "arquivo";
}

function extension(mime: string, storagePath: string | null): string | null {
  const ofPath = storagePath?.split("/").pop()?.split(".");
  const external = ofPath && ofPath.length > 1 ? ofPath.pop()?.toLowerCase() : undefined;
  if (external && external !== "bin" && /^[a-z0-9]{1,8}$/.test(external)) return external;
  const byMime = extFromMime(mime);
  return byMime && byMime !== "bin" ? byMime : null;
}


function timestamp(sentAt: string | null, timezone: string): string | null {
  if (!sentAt) return null;
  const instant = new Date(sentAt);
  if (Number.isNaN(instant.getTime())) return null;
  try {
    const parts = Object.fromEntries(
      new Intl.DateTimeFormat("en-CA", {
        timeZone: timezone,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        hourCycle: "h23",
      })
        .formatToParts(instant)
        .map((p) => [p.type, p.value]),
    ) as Record<string, string>;
    return `${parts.year}-${parts.month}-${parts.day}-${parts.hour}h${parts.minute}`;
  } catch {
    return null;
  }
}

export function nomeParaBaixar(media: MidiaParaBaixar, timezone: string): string {
  if (media.nomeOriginal) return media.nomeOriginal;
  const mime = (media.media_mime ?? "").toLowerCase();
  const parts = [prefixOfType(mime), timestamp(media.sent_at, timezone), media.id.replace(/-/g, "").slice(0, 6)]
    .filter(Boolean)
    .join("-");
  const external = extension(mime, media.media_storage_path);
  return external ? `${parts}.${external}` : parts;
}
