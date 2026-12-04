import { z } from "zod";
import {
  CHAVES_DE_METADADOS_DA_CAMPANHA,
  type AtribuicaoDeAnuncio,
} from "@/lib/leads/atribuicao-de-anuncio";

export type MetadadosDaCampanhaGoogle = NonNullable<AtribuicaoDeAnuncio["metadadosDaCampanha"]>;

export const CHAVES_DE_METADADOS_GOOGLE = CHAVES_DE_METADADOS_DA_CAMPANHA;


// sendo rótulo; gclid/gbraid/wbraid identificam o clique, nunca a conta.
const ALIASES_OF_ID = {
  google_campaign_id: ["google_campaign_id", "campaignid", "campaign_id"],
  google_adgroup_id: ["google_adgroup_id", "adgroupid", "adgroup_id"],
  google_ad_id: ["google_ad_id", "creative", "ad_id"],
  google_customer_id: ["google_customer_id", "customerid", "customer_id"],
} as const;

export const CHAVES_DE_CAPTURA_GOOGLE = [
  ...CHAVES_DE_METADADOS_GOOGLE,
  ...Object.values(ALIASES_OF_ID).flat(),
] as const;

const label = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .refine((v) => !/[{}<>\u0000-\u001f\u007f]/.test(v))
  .refine(
    (v) =>
      !/(?:[a-z][a-z0-9+.-]*:\/\/|https?:|javascript:|data:|file:|mailto:|tel:|about:|www\.)/i.test(
        v,
      ),
  );
const id = z
  .string()
  .trim()
  .regex(/^[0-9]{1,30}$/);
const account = z
  .string()
  .trim()
  .regex(/^(?:[0-9]{10}|[0-9]{3}-[0-9]{3}-[0-9]{4})$/)
  .transform((v) => v.replaceAll("-", ""));

/** Mesma lista no clique, na leitura do recibo e na estampa; nunca espalha query_raw. */
export function normalizarMetadadosGoogle(payload: unknown): MetadadosDaCampanhaGoogle {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return {};
  const entry = Object.fromEntries(
    Object.entries(payload).map(([k, v]) => [k.trim().toLowerCase(), v]),
  );


  for (const key of CHAVES_DE_CAPTURA_GOOGLE) {
    if (Object.hasOwn(payload, key)) entry[key] = (payload as Record<string, unknown>)[key];
  }
  const result: MetadadosDaCampanhaGoogle = {};
  for (const key of CHAVES_DE_METADADOS_GOOGLE) {
    if (!key.startsWith("utm_")) continue;
    const read = label.safeParse(entry[key]);
    if (read.success) result[key] = read.data;
  }
  for (const [key, aliases] of Object.entries(ALIASES_OF_ID)) {


    const candidates = Object.hasOwn(entry, key) ? [key] : aliases;
    for (const alias of candidates) {
      const read = (key === "google_customer_id" ? account : id).safeParse(entry[alias]);
      if (!read.success) continue;
      result[key as keyof typeof ALIASES_OF_ID] = read.data;
      break;
    }
  }
  return result;
}
