import type { SupabaseClient } from "@supabase/supabase-js";

import type { Queryable } from "@/lib/agent-engine/queue/queue";

import { BUCKET_DAS_MIDIAS, TAMANHO_MAXIMO_DA_MIDIA } from "@/lib/templates/midias";
import { MAX_MEDIA_BYTES } from "@/lib/messaging/media/types";

export const BUCKET_DA_MIDIA_DA_CAMPANHA = BUCKET_DAS_MIDIAS;

export const TAMANHO_MAXIMO_DO_VIDEO = 16 * 1024 * 1024;

export const TETO_DE_LEGENDA = 1024;

export const TETO_DIARIO_DE_MIDIA_POR_NUMERO = 30;

export const ABORDAGENS_COM_MIDIA_DESDE_SQL =
  "select count(*)::int as n from prospecting_candidates p join messages m on m.organization_id = p.organization_id and m.id = p.message_id where p.organization_id = $1 and p.attempted_at >= $3 and m.channel_session_id = $2 and m.created_at >= $3 and m.type in ('image','video','document') and m.status <> 'failed'";

export async function abordagensComMidiaDesde(
  db: Queryable,
  organizationId: string,
  channelSessionId: string,
  since: Date,
): Promise<number> {
  const { rows } = await db.query<{ n: number }>(ABORDAGENS_COM_MIDIA_DESDE_SQL, [
    organizationId,
    channelSessionId,
    since,
  ]);
  return rows[0]?.n ?? 0;
}

export type TipoDeMidiaDaAbordagem = "image" | "video" | "document";

export interface MidiaDaAbordagem {
  storage_path: string;
  media_mime: string;
  media_size_bytes: number;
}

const RULES: Record<string, { tipo: TipoDeMidiaDaAbordagem; teto: number }> = {
  "image/jpeg": { tipo: "image", teto: TAMANHO_MAXIMO_DA_MIDIA },
  "image/png": { tipo: "image", teto: TAMANHO_MAXIMO_DA_MIDIA },
  "image/webp": { tipo: "image", teto: TAMANHO_MAXIMO_DA_MIDIA },
  "video/mp4": { tipo: "video", teto: TAMANHO_MAXIMO_DO_VIDEO },
  "video/3gpp": { tipo: "video", teto: TAMANHO_MAXIMO_DO_VIDEO },
  "video/quicktime": { tipo: "video", teto: TAMANHO_MAXIMO_DO_VIDEO },
  "application/pdf": { tipo: "document", teto: MAX_MEDIA_BYTES },
};

export type ClassificacaoDaMidiaDaAbordagem =
  { ok: true; tipo: TipoDeMidiaDaAbordagem; mime: string } | { ok: false; motivo: string };

export function mimeNormalizado(mime: string | null | undefined): string {
  return (mime ?? "").split(";")[0]!.trim().toLowerCase();
}

const REASON_OF_TYPE =
  "The outreach media must be an image (jpg, png or webp), a video (mp4, 3gp or mov) or a PDF. Audio and other documents don't go out in a cold outreach.";

export function classificarMidiaDaAbordagem(media: {
  media_mime?: string | null;
  media_size_bytes?: number | null;
}): ClassificacaoDaMidiaDaAbordagem {
  const mime = mimeNormalizado(media.media_mime);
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

export function problemaNaMidiaDaAbordagem(mediaLocal: {
  media_mime?: string | null;
  media_size_bytes?: number | null;
}): string | null {
  const classified = classificarMidiaDaAbordagem(mediaLocal);
  return classified.ok ? null : classified.motivo;
}

export const VALIDADE_DA_URL_DA_MIDIA_S = 60 * 60 * 24;

export type MidiaProntaParaEnvio =
  | { ok: true; tipo: TipoDeMidiaDaAbordagem; mime: string; url: string }
  | { ok: false; motivo: string };

export async function prepararMidiaDaAbordagem(
  admin: SupabaseClient,
  mediaLocal2: MidiaDaAbordagem | null | undefined,
): Promise<MidiaProntaParaEnvio | null> {
  if (!mediaLocal2) return null;
  const classified = classificarMidiaDaAbordagem(mediaLocal2);
  if (!classified.ok) return { ok: false, motivo: classified.motivo };
  const { data, error } = await admin.storage
    .from(BUCKET_DA_MIDIA_DA_CAMPANHA)
    .createSignedUrl(mediaLocal2.storage_path, VALIDADE_DA_URL_DA_MIDIA_S);
  const url = data?.signedUrl?.trim();
  if (error || !url)
    return {
      ok: false,
      motivo:
        "The outreach media couldn't be prepared: the configured file isn't in this installation's Storage. Choose the file again before resuming the campaign.",
    };
  return { ok: true, tipo: classified.tipo, mime: classified.mime, url };
}
