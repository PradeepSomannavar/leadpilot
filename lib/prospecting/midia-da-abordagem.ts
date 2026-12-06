import type { SupabaseClient } from "@supabase/supabase-js";

import type { Queryable } from "@/lib/agent-engine/queue/queue";

import { BUCKET_DAS_MIDIAS, TAMANHO_MAXIMO_DA_MIDIA } from "@/lib/templates/midias";
import { MAX_MEDIA_BYTES } from "@/lib/messaging/media/types";

export const CAMPAIGN_MEDIA_BUCKET = BUCKET_DAS_MIDIAS;

export const MAX_VIDEO_SIZE = 16 * 1024 * 1024;

export const CAPTION_CAP = 1024;

export const DAILY_MEDIA_CAP_PER_NUMBER = 30;

export const OUTREACHES_WITH_MEDIA_SINCE_SQL =
  "select count(*)::int as n from prospecting_candidates p join messages m on m.organization_id = p.organization_id and m.id = p.message_id where p.organization_id = $1 and p.attempted_at >= $3 and m.channel_session_id = $2 and m.created_at >= $3 and m.type in ('image','video','document') and m.status <> 'failed'";

export async function outreachesWithMediaSince(
  db: Queryable,
  organizationId: string,
  channelSessionId: string,
  since: Date,
): Promise<number> {
  const { rows } = await db.query<{ n: number }>(OUTREACHES_WITH_MEDIA_SINCE_SQL, [
    organizationId,
    channelSessionId,
    since,
  ]);
  return rows[0]?.n ?? 0;
}

export type OutreachMediaType = "image" | "video" | "document";

export interface OutreachMedia {
  storage_path: string;
  media_mime: string;
  media_size_bytes: number;
}

const RULES: Record<string, { tipo: OutreachMediaType; teto: number }> = {
  "image/jpeg": { tipo: "image", teto: TAMANHO_MAXIMO_DA_MIDIA },
  "image/png": { tipo: "image", teto: TAMANHO_MAXIMO_DA_MIDIA },
  "image/webp": { tipo: "image", teto: TAMANHO_MAXIMO_DA_MIDIA },
  "video/mp4": { tipo: "video", teto: MAX_VIDEO_SIZE },
  "video/3gpp": { tipo: "video", teto: MAX_VIDEO_SIZE },
  "video/quicktime": { tipo: "video", teto: MAX_VIDEO_SIZE },
  "application/pdf": { tipo: "document", teto: MAX_MEDIA_BYTES },
};

export type OutreachMediaClassification =
  { ok: true; tipo: OutreachMediaType; mime: string } | { ok: false; motivo: string };

export function normalizedMime(mime: string | null | undefined): string {
  return (mime ?? "").split(";")[0]!.trim().toLowerCase();
}

const REASON_OF_TYPE =
  "The outreach media must be an image (jpg, png or webp), a video (mp4, 3gp or mov) or a PDF. Audio and other documents don't go out in a cold outreach.";

export function classifyOutreachMedia(media: {
  media_mime?: string | null;
  media_size_bytes?: number | null;
}): OutreachMediaClassification {
  const mime = normalizedMime(media.media_mime);
  const rule = RULES[mime];
  if (!rule) return { ok: false, motivo: REASON_OF_TYPE };
  const size = Number(media.media_size_bytes ?? 0);
  if (!Number.isFinite(size) || size <= 0)
    return { ok: false, motivo: "The outreach media has no known size." };
  if (size > rule.teto)
    return {
      ok: false,
      motivo: `The outreach media exceeds the ${Math.floor(
        rule.teto / (1024 * 1024),
      )} MB limit for this type of file.`,
    };
  return { ok: true, tipo: rule.tipo, mime };
}

export function outreachMediaProblem(mediaLocal: {
  media_mime?: string | null;
  media_size_bytes?: number | null;
}): string | null {
  const classified = classifyOutreachMedia(mediaLocal);
  return classified.ok ? null : classified.motivo;
}

export const MEDIA_URL_TTL_S = 60 * 60 * 24;

export type SendReadyMedia =
  | { ok: true; tipo: OutreachMediaType; mime: string; url: string }
  | { ok: false; motivo: string };

export async function prepareOutreachMedia(
  admin: SupabaseClient,
  mediaLocal2: OutreachMedia | null | undefined,
): Promise<SendReadyMedia | null> {
  if (!mediaLocal2) return null;
  const classified = classifyOutreachMedia(mediaLocal2);
  if (!classified.ok) return { ok: false, motivo: classified.motivo };
  const { data, error } = await admin.storage
    .from(CAMPAIGN_MEDIA_BUCKET)
    .createSignedUrl(mediaLocal2.storage_path, MEDIA_URL_TTL_S);
  const url = data?.signedUrl?.trim();
  if (error || !url)
    return {
      ok: false,
      motivo:
        "The outreach media couldn't be prepared: the configured file isn't in this installation's Storage. Choose the file again before resuming the campaign.",
    };
  return { ok: true, tipo: classified.tipo, mime: classified.mime, url };
}
