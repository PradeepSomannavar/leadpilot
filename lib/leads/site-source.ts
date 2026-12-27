
import type { createAdminClient } from "@/lib/supabase/admin";

type Admin = ReturnType<typeof createAdminClient>;


export const CODE_VERSION = "dk1";


export const UTM_KEYS = [
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_term",
  "utm_content",


  "utm_adset",
  "utm_ad",
  "utm_placement",
  "gclid",
  "fbclid",
] as const;


const SIZE_MAXIMUM_OF_VALUE = 200;


export const MAX_CODE_LENGTH = 3000;

export interface PageSource {

  utm: Record<string, string>;

  capturadaEm: string | null;
}

const RE_OF_CODE = new RegExp(
  `\\[${CODE_VERSION}:([A-Za-z0-9_-]{1,${MAX_CODE_LENGTH}})\\]`,
);

export function normalizeUtm(load: unknown): Record<string, string> {
  if (!load || typeof load !== "object" || Array.isArray(load)) return {};
  const utm: Record<string, string> = {};
  for (const [raw, value] of Object.entries(load as Record<string, unknown>)) {
    const key = raw.trim().toLowerCase();
    if (!(UTM_KEYS as readonly string[]).includes(key)) continue;
    if (typeof value !== "string") continue;
    const clean = value.trim().slice(0, SIZE_MAXIMUM_OF_VALUE);
    if (clean === "") continue;
    utm[key] = clean;
  }
  return utm;
}


export function buildSiteSourceCode(utm: Record<string, string>): string | null {
  const normalized = normalizeUtm(utm);
  if (Object.keys(normalized).length === 0) return null;
  const sorted: Record<string, string> = {};
  for (const key of [...Object.keys(normalized)].sort()) sorted[key] = normalized[key]!;
  const load = Buffer.from(JSON.stringify(sorted), "utf8").toString("base64url");


  if (load.length > MAX_CODE_LENGTH) return null;
  return `[dk${CODE_VERSION.slice(2)}:${load}]`;
}


export function extractPageSource(text: string | null | undefined): PageSource | null {
  if (!text) return null;
  const found = RE_OF_CODE.exec(text);
  if (!found?.[1]) return null;
  try {
    const json = Buffer.from(found[1], "base64url").toString("utf8");
    const utm = normalizeUtm(JSON.parse(json));
    if (Object.keys(utm).length === 0) return null;
    return { utm, capturadaEm: null };
  } catch {


    return null;
  }
}


export async function stampPageSource(
  admin: Admin,
  organizationId: string,
  contactId: string,
  source: PageSource,
  inference?: { inferidaPor: "horario"; sourceAnterior: string | null },
): Promise<boolean> {
  const { error } = await admin.rpc("fn_estampar_atribuicao_de_anuncio", {
    p_org: organizationId,
    p_contact: contactId,
    p_platform: "site",
    p_metadata: {
      ad_platform: "site",
      ad_source_id: null,
      origem: "site",
      origem_capturada_em: source.capturadaEm,


      ...(inference
        ? {
            origem_inferida_por: inference.inferidaPor,
            origem_inferida_source_anterior: inference.sourceAnterior,
          }
        : {}),
      ...source.utm,
    },
  });
  return !error;
}


export async function isFirstContactMessage(
  admin: Admin,
  organizationId: string,
  contactId: string,
  messageId: string | null,
): Promise<boolean> {
  const { data, count, error } = await admin
    .from("messages")
    .select("id", { count: "exact" })
    .eq("organization_id", organizationId)
    .eq("contact_id", contactId)
    .eq("direction", "inbound")
    .order("sent_at", { ascending: true })
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();
  if (error || !data) return false;
  if (messageId) return data.id === messageId;
  return (count ?? 0) === 1;
}
