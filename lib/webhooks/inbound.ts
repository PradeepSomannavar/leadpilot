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

/**
 * Chaves que a PLATAFORMA do formulário põe no envio e que não são resposta de
 * ninguém.
 */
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

/**
 * As chaves com que uma PLATAFORMA DE ANÚNCIO marca o clique que trouxe a pessoa
 * (issue #2317).
 */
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

/**
 * A chave é de anúncio? Normaliza a chave do payload (é o que os mapeadores
 * dedicados precisam chamar quando o identificador do campo deles é livre — o …
 */
export function ehChaveDeAnuncio(chave: string): boolean {
  return CHAVES_DE_ANUNCIO.has(chave.trim().toLowerCase());
}

// A regra mora em `lib/channels/phone-variants.ts`, que o componente de cliente
// também importa (este módulo carrega `node:crypto`).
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
    if (str === null) continue; // objetos/arrays aninhados: descartados no v1
    const chave = key.toLowerCase();
    // As chaves de CAMPANHA — `utm_*` e as de anúncio reservadas — descrevem como
    // a pessoa CHEGOU, não o que ela respondeu:
    if (chave.startsWith("utm_") || CHAVES_DE_ANUNCIO.has(chave)) source_metadata[chave] = str;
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

/**
 * `fb.1.<instante em ms>.<clique>` — o `fbc` que o pixel da Meta escreve no
 * navegador quando o anúncio levou a uma página.
 */
export function fbcAPartirDoFbclid(fbclid: string, capturadoEmMs: number): string {
  return `fb.1.${capturadoEmMs}.${fbclid}`;
}

/** String não-vazia de um valor de payload (string, número) ou null. */
function chaveDeAnuncio(valor: unknown): string | null {
  if (typeof valor === "string") return valor.trim() || null;
  if (typeof valor === "number") return String(valor);
  return null;
}

/**
 * A atribuição de anúncio do webhook de entrada (issue #2317) — a MESMA gravação
 * do clique-pro-WhatsApp, a partir de outro transporte: o formulário.
 */
export function extrairAtribuicaoDoInbound(
  origens: Record<string, unknown>,
): AtribuicaoDeAnuncio | null {
  const chaves: Record<string, string> = {};
  for (const [key, value] of Object.entries(origens)) {
    const k = key.trim().toLowerCase();
    if (!CHAVES_DE_ANUNCIO.has(k)) continue;
    const v = chaveDeAnuncio(value);
    if (v !== null) chaves[k] = v;
  }

  const fbclid = chaves.fbclid ?? null;
  const fbc = chaves.fbc ?? null;
  const gclid = chaves.gclid ?? null;
  const plataforma: PlataformaDeAnuncio | null =
    fbclid || fbc ? "meta_ads" : gclid ? "google_ads" : null;
  if (!plataforma) return null;

  const sourceId = plataforma === "meta_ads" ? (fbclid ?? fbc) : gclid;
  if (!sourceId) return null;

  return {
    plataforma,
    sourceId,
    adId: chaves.ad_id ?? null,
    titulo: null,
    corpo: null,
    sourceUrl: null,
    // Na Meta, a identidade de quem chegou por PÁGINA é o par `fbc`/`fbp` (o
    // cookie que o pixel escreveu), não o `ctwa_clid` do anúncio …
    ...(plataforma === "meta_ads"
      ? {
          identidadeDoNavegador: {
            fbc: fbc ?? (fbclid ? fbcAPartirDoFbclid(fbclid, Date.now()) : null),
            fbp: chaves.fbp ?? null,
          },
        }
      : {}),
    bruto: chaves,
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
