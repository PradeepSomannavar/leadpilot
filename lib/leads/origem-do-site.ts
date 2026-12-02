
import type { createAdminClient } from "@/lib/supabase/admin";

type Admin = ReturnType<typeof createAdminClient>;


export const VERSAO_DO_CODIGO = "dk1";


export const CHAVES_DE_UTM = [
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


export const TAMANHO_MAXIMO_DO_CODIGO = 3000;

export interface OrigemDaPagina {

  utm: Record<string, string>;

  capturadaEm: string | null;
}

const RE_OF_CODE = new RegExp(
  `\\[${VERSAO_DO_CODIGO}:([A-Za-z0-9_-]{1,${TAMANHO_MAXIMO_DO_CODIGO}})\\]`,
);

export function normalizarUtm(load: unknown): Record<string, string> {
  if (!load || typeof load !== "object" || Array.isArray(load)) return {};
  const utm: Record<string, string> = {};
  for (const [raw, value] of Object.entries(load as Record<string, unknown>)) {
    const key = raw.trim().toLowerCase();
    if (!(CHAVES_DE_UTM as readonly string[]).includes(key)) continue;
    if (typeof value !== "string") continue;
    const clean = value.trim().slice(0, SIZE_MAXIMUM_OF_VALUE);
    if (clean === "") continue;
    utm[key] = clean;
  }
  return utm;
}


export function montarCodigoDeOrigemDoSite(utm: Record<string, string>): string | null {
  const normalized = normalizarUtm(utm);
  if (Object.keys(normalized).length === 0) return null;
  const sorted: Record<string, string> = {};
  for (const key of [...Object.keys(normalized)].sort()) sorted[key] = normalized[key]!;
  const load = Buffer.from(JSON.stringify(sorted), "utf8").toString("base64url");


  if (load.length > TAMANHO_MAXIMO_DO_CODIGO) return null;
  return `[dk${VERSAO_DO_CODIGO.slice(2)}:${load}]`;
}


export function extrairOrigemDaPagina(text: string | null | undefined): OrigemDaPagina | null {
  if (!text) return null;
  const found = RE_OF_CODE.exec(text);
  if (!found?.[1]) return null;
  try {
    const json = Buffer.from(found[1], "base64url").toString("utf8");
    const utm = normalizarUtm(JSON.parse(json));
    if (Object.keys(utm).length === 0) return null;
    return { utm, capturadaEm: null };
  } catch {


    return null;
  }
}


export async function estamparOrigemDaPagina(
  admin: Admin,
  organizationId: string,
  contactId: string,
  source: OrigemDaPagina,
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


export async function ehAPrimeiraMensagemDoContato(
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
