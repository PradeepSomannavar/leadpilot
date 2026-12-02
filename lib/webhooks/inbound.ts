/**
 * Parsing do inbound de captação: field_map → lead normalizado + HMAC.
 * Sem I/O — puro, testável. A rota (webhooks/in/[token]) faz o resto.
 */
import { createHmac, timingSafeEqual } from "node:crypto";

import { normalizePhoneBR } from "@/lib/channels/phone-variants";
import type {
  AtribuicaoDeAnuncio,
  PlataformaDeAnuncio,
} from "@/lib/leads/atribuicao-de-anuncio";

export interface FieldMap {
  name?: string[];
  phone?: string[];
  email?: string[];
}

const DEFAULT_FIELD_MAP: Required<FieldMap> = {
  name: ["name", "nome", "full_name", "fullname"],
  phone: ["phone", "telefone", "whatsapp", "celular", "phone_number", "tel"],
  email: ["email", "e-mail", "mail"],
};

export const CHAVES_DE_PLATAFORMA = new Set([
  "__refer",
  "__form_id",
  "__is_ajax",
  "__queried_post_id",
  "_wpnonce",
  "_wp_http_referer",
  "_jet_engine_refer",
  "_jet_engine_booking_form_id",
  "jfb_preview_nonce",
  "_jfb_current_render_states",
  "_jfb_current_render_states[]",
]);

export const CHAVES_DE_ANUNCIO: ReadonlySet<string> = new Set([
  "fbclid",
  "fbc",
  "fbp",
  "gclid",
  "ad_id",
  "adset_id",
  "campaign_id",
]);

export interface MappedLead {
  name: string | null;
  phone: string | null;
  email: string | null;
  custom_fields: Record<string, string>;
  source_metadata: Record<string, string>;
}

export function ehChaveDeAnuncio(keyLocal: string): boolean {
  return CHAVES_DE_ANUNCIO.has(keyLocal.trim().toLowerCase());
}

export { normalizePhoneBR };

function firstMatch(payload: Record<string, unknown>, aliases: string[]): { key: string; value: string } | null {
  const lowered = new Map(Object.keys(payload).map((k) => [k.toLowerCase(), k]));
  for (const alias of aliases) {
    const key = lowered.get(alias.toLowerCase());
    if (key !== undefined) {
      const v = payload[key];
      if (typeof v === "string" && v.trim()) return { key, value: v.trim() };
    }
  }
  return null;
}

export function mapInboundPayload(
  payload: Record<string, unknown>,
  fieldMap: FieldMap = {},
): MappedLead {
  const map: Required<FieldMap> = {
    name: [...(fieldMap.name ?? []), ...DEFAULT_FIELD_MAP.name],
    phone: [...(fieldMap.phone ?? []), ...DEFAULT_FIELD_MAP.phone],
    email: [...(fieldMap.email ?? []), ...DEFAULT_FIELD_MAP.email],
  };

  const nameHit = firstMatch(payload, map.name);
  const phoneHit = firstMatch(payload, map.phone);
  const emailHit = firstMatch(payload, map.email);
  const consumed = new Set([nameHit?.key, phoneHit?.key, emailHit?.key].filter(Boolean));

  const custom_fields: Record<string, string> = {};
  const source_metadata: Record<string, string> = {};
  for (const [key, value] of Object.entries(payload)) {
    if (consumed.has(key) || CHAVES_DE_PLATAFORMA.has(key)) continue;
    const str =
      typeof value === "string" ? value : typeof value === "number" || typeof value === "boolean" ? String(value) : null;
    if (str === null) continue;
    const keyLocal2 = key.toLowerCase();
    if (keyLocal2.startsWith("utm_") || CHAVES_DE_ANUNCIO.has(keyLocal2)) source_metadata[keyLocal2] = str;
    else custom_fields[key] = str;
  }

  return {
    name: nameHit?.value ?? null,
    phone: normalizePhoneBR(phoneHit?.value),
    email: emailHit?.value ?? null,
    custom_fields,
    source_metadata,
  };
}

export function fbcAPartirDoFbclid(fbclid: string, capturedInMs: number): string {
  return `fb.1.${capturedInMs}.${fbclid}`;
}

function keyOfAd(valueLocal: unknown): string | null {
  if (typeof valueLocal === "string") return valueLocal.trim() || null;
  if (typeof valueLocal === "number") return String(valueLocal);
  return null;
}

export function extrairAtribuicaoDoInbound(
  sources: Record<string, unknown>,
): AtribuicaoDeAnuncio | null {
  const keysLocal: Record<string, string> = {};
  for (const [key, value] of Object.entries(sources)) {
    const k = key.trim().toLowerCase();
    if (!CHAVES_DE_ANUNCIO.has(k)) continue;
    const v = keyOfAd(value);
    if (v !== null) keysLocal[k] = v;
  }

  const fbclid = keysLocal.fbclid ?? null;
  const fbc = keysLocal.fbc ?? null;
  const gclid = keysLocal.gclid ?? null;
  const platform: PlataformaDeAnuncio | null =
    fbclid || fbc ? "meta_ads" : gclid ? "google_ads" : null;
  if (!platform) return null;

  const sourceId = platform === "meta_ads" ? (fbclid ?? fbc) : gclid;
  if (!sourceId) return null;

  return {
    plataforma: platform,
    sourceId,
    adId: keysLocal.ad_id ?? null,
    titulo: null,
    corpo: null,
    sourceUrl: null,
    ...(platform === "meta_ads"
      ? {
          identidadeDoNavegador: {
            fbc: fbc ?? (fbclid ? fbcAPartirDoFbclid(fbclid, Date.now()) : null),
            fbp: keysLocal.fbp ?? null,
          },
        }
      : {}),
    bruto: keysLocal,
  };
}

/** HMAC SHA-256 hex do raw body. Header: X-Deskcomm-Signature. */
export function verifyInboundSignature(rawBody: string, header: string | null, secret: string): boolean {
  if (!header) return false;
  const expected = createHmac("sha256", secret).update(rawBody).digest("hex");
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(header, "utf8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}
