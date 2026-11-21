/** A MÍDIA FIXA DA PRIMEIRA ABORDAGEM (#4581). */
import type { SupabaseClient } from "@supabase/supabase-js";

import type { Queryable } from "@/lib/agent-engine/queue/queue";

import { BUCKET_DAS_MIDIAS, TAMANHO_MAXIMO_DA_MIDIA } from "@/lib/templates/midias";
import { MAX_MEDIA_BYTES } from "@/lib/messaging/media/types";

/** O bucket onde o arquivo já existe: o das mídias do atendimento. */
export const BUCKET_DA_MIDIA_DA_CAMPANHA = BUCKET_DAS_MIDIAS;

/**
 * 16 MB — o teto de VÍDEO do WhatsApp oficial, a mesma fonte que fixa 5 MB para
 * imagem e 16 MB para áudio (`TAMANHO_MAXIMO_DO_AUDIO`, `lib/templates/midias.ts`). …
 */
export const TAMANHO_MAXIMO_DO_VIDEO = 16 * 1024 * 1024;

/**
 * O teto de legenda de uma mídia no WhatsApp. A PRIMEIRA bolha vira legenda
 * quando a campanha tem mídia, então ela precisa caber aqui — o resto da …
 */
export const TETO_DE_LEGENDA = 1024;

/**
 * O TETO DIÁRIO DE ABORDAGENS COM MÍDIA, POR NÚMERO (decisão do dono, 15/11,
 * doc 358 › 2A).
 */
export const TETO_DIARIO_DE_MIDIA_POR_NUMERO = 30;

/**
 * Quantas abordagens COM MÍDIA este número já mandou desde `desde` (o início do
 * dia no fuso da janela do número). Fonte:
 */
export const ABORDAGENS_COM_MIDIA_DESDE_SQL =
  "select count(*)::int as n from prospecting_candidates p join messages m on m.organization_id = p.organization_id and m.id = p.message_id where p.organization_id = $1 and p.attempted_at >= $3 and m.channel_session_id = $2 and m.created_at >= $3 and m.type in ('image','video','document') and m.status <> 'failed'";

export async function abordagensComMidiaDesde(
  db: Queryable,
  organizationId: string,
  channelSessionId: string,
  desde: Date,
): Promise<number> {
  const { rows } = await db.query<{ n: number }>(ABORDAGENS_COM_MIDIA_DESDE_SQL, [
    organizationId,
    channelSessionId,
    desde,
  ]);
  return rows[0]?.n ?? 0;
}

/** O tipo que o canal entende — o mesmo vocabulário de `messages.type`. */
export type TipoDeMidiaDaAbordagem = "image" | "video" | "document";

/** O que a configuração da campanha guarda: a DESCRIÇÃO de um arquivo existente. */
export interface MidiaDaAbordagem {
  /** Caminho no bucket `whatsapp-media`, sob `{org}/`. */
  storage_path: string;
  media_mime: string;
  /** Tamanho gravado pela rota de upload que recebeu o arquivo. */
  media_size_bytes: number;
}

/** A lista FECHADA do que pode ir numa abordagem fria, com o teto de cada tipo. */
const REGRAS: Record<string, { tipo: TipoDeMidiaDaAbordagem; teto: number }> = {
  "image/jpeg": { tipo: "image", teto: TAMANHO_MAXIMO_DA_MIDIA },
  "image/png": { tipo: "image", teto: TAMANHO_MAXIMO_DA_MIDIA },
  "image/webp": { tipo: "image", teto: TAMANHO_MAXIMO_DA_MIDIA },
  "video/mp4": { tipo: "video", teto: TAMANHO_MAXIMO_DO_VIDEO },
  "video/3gpp": { tipo: "video", teto: TAMANHO_MAXIMO_DO_VIDEO },
  "video/quicktime": { tipo: "video", teto: TAMANHO_MAXIMO_DO_VIDEO },
  // PDF: o único documento da fatia. O teto é o do bucket (50 MB); o do WhatsApp
  // para documento é maior, então quem manda aqui é o que o Storage aceita.
  "application/pdf": { tipo: "document", teto: MAX_MEDIA_BYTES },
};

export type ClassificacaoDaMidiaDaAbordagem =
  { ok: true; tipo: TipoDeMidiaDaAbordagem; mime: string } | { ok: false; motivo: string };

/** O mime normalizado: minúsculo e sem parâmetros (`;charset=…`). */
export function mimeNormalizado(mime: string | null | undefined): string {
  return (mime ?? "").split(";")[0]!.trim().toLowerCase();
}

const MOTIVO_DE_TIPO =
  "The outreach media must be an image (jpg, png or webp), a video (mp4, 3gp or mov) or a PDF. Audio and other documents don't go out in a cold outreach.";

/**
 * A mídia da campanha pode ir junto da primeira abordagem? Tipo primeiro, depois
 * tamanho — a mesma ordem da tela:
 */
export function classificarMidiaDaAbordagem(midia: {
  media_mime?: string | null;
  media_size_bytes?: number | null;
}): ClassificacaoDaMidiaDaAbordagem {
  const mime = mimeNormalizado(midia.media_mime);
  const regra = REGRAS[mime];
  if (!regra) return { ok: false, motivo: MOTIVO_DE_TIPO };
  const tamanho = Number(midia.media_size_bytes ?? 0);
  if (!Number.isFinite(tamanho) || tamanho <= 0)
    return { ok: false, motivo: "The outreach media has no known size." };
  if (tamanho > regra.teto)
    return {
      ok: false,
      motivo: `The outreach media exceeds the ${Math.floor(
        regra.teto / (1024 * 1024),
      )} MB limit for this type of file.`,
    };
  return { ok: true, tipo: regra.tipo, mime };
}

/**
 * Por que a mídia NÃO pode ir; `null` quando pode. Existe para o schema Zod e
 * para a tela dizerem a MESMA frase — a mesma régua de `problemaNoTextoDaSaida`.
 */
export function problemaNaMidiaDaAbordagem(midia: {
  media_mime?: string | null;
  media_size_bytes?: number | null;
}): string | null {
  const classificada = classificarMidiaDaAbordagem(midia);
  return classificada.ok ? null : classificada.motivo;
}

/** Quanto tempo a URL assinada continua valendo, em segundos. */
export const VALIDADE_DA_URL_DA_MIDIA_S = 60 * 60 * 24;

export type MidiaProntaParaEnvio =
  | { ok: true; tipo: TipoDeMidiaDaAbordagem; mime: string; url: string }
  | { ok: false; motivo: string };

/**
 * Prepara o envio: confere o descritor e assina a URL do arquivo que JÁ está no
 * Storage. Nada é baixado nem reenviado — a assinatura é metadado.
 */
export async function prepararMidiaDaAbordagem(
  admin: SupabaseClient,
  midia: MidiaDaAbordagem | null | undefined,
): Promise<MidiaProntaParaEnvio | null> {
  if (!midia) return null;
  const classificada = classificarMidiaDaAbordagem(midia);
  if (!classificada.ok) return { ok: false, motivo: classificada.motivo };
  const { data, error } = await admin.storage
    .from(BUCKET_DA_MIDIA_DA_CAMPANHA)
    .createSignedUrl(midia.storage_path, VALIDADE_DA_URL_DA_MIDIA_S);
  const url = data?.signedUrl?.trim();
  if (error || !url)
    return {
      ok: false,
      motivo:
        "The outreach media couldn't be prepared: the configured file isn't in this installation's Storage. Choose the file again before resuming the campaign.",
    };
  return { ok: true, tipo: classificada.tipo, mime: classificada.mime, url };
}
