import {
  lerIdentificadoresGoogle,
  type IdentificadoresGoogle,
} from "@/lib/plataformas-de-anuncio/google/identificadores";
import type { SupabaseClient } from "@supabase/supabase-js";

import { ehPlataformaConhecida } from "@/lib/plataformas-de-anuncio/registry";
import type { PlataformaDeAnuncio } from "@/lib/plataformas-de-anuncio/types";

export interface AtribuicaoParaEnvio {
  plataforma: PlataformaDeAnuncio;
  cliqueDeOrigem: string;
  telefone: string | null;
  identidadeDoNavegador?: { fbc: string | null; fbp: string | null };
  identificadoresGoogle?: IdentificadoresGoogle;
}

export type LeituraDeAtribuicao =
  | { temAtribuicao: true; atribuicao: AtribuicaoParaEnvio }
  | { temAtribuicao: false; motivo: "sem_contato" | "sem_atribuicao" | "plataforma_desconhecida" };

/**
 * ⚠️ FILTRA `organization_id` MESMO TENDO O ID DO CONTATO. O chamador é um
 * worker com client service-role, que bypassa RLS:
 */
export async function lerAtribuicao(
  admin: SupabaseClient,
  organizationId: string,
  contactId: string | null,
): Promise<LeituraDeAtribuicao> {
  if (!contactId) return { temAtribuicao: false, motivo: "sem_contato" };

  const { data, error } = await admin
    .from("contacts")
    .select("phone_number, source_metadata")
    .eq("id", contactId)
    .eq("organization_id", organizationId)
    .maybeSingle();

  if (error) throw new Error("Couldn't read the contact's origin.");
  if (!data) return { temAtribuicao: false, motivo: "sem_contato" };

  const row = data as { phone_number: string | null; source_metadata: unknown };
  const meta =
    row.source_metadata && typeof row.source_metadata === "object"
      ? (row.source_metadata as Record<string, unknown>)
      : {};

  const click = typeof meta.ad_source_id === "string" ? meta.ad_source_id.trim() : "";
  const phone = row.phone_number ? row.phone_number.replace(/\D/g, "") || null : null;

  const fbc = typeof meta.fbc === "string" && meta.fbc.trim() !== "" ? meta.fbc.trim() : null;
  const fbp = typeof meta.fbp === "string" && meta.fbp.trim() !== "" ? meta.fbp.trim() : null;

  const ofPage =
    meta.ad_click_source === "site" ||
    (!click && meta.ad_platform === "site" && utmOfMeta(meta.utm_source));
  if (ofPage) {
    return {
      temAtribuicao: true,
      atribuicao: {
        plataforma: "meta_ads",
        cliqueDeOrigem: "",
        telefone: phone,
        ...(fbc || fbp ? { identidadeDoNavegador: { fbc, fbp } } : {}),
      },
    };
  }

  if (!click) return { temAtribuicao: false, motivo: "sem_atribuicao" };

  if (!ehPlataformaConhecida(meta.ad_platform)) {
    return { temAtribuicao: false, motivo: "plataforma_desconhecida" };
  }

  const raw =
    meta.ad_raw && typeof meta.ad_raw === "object" ? (meta.ad_raw as Record<string, unknown>) : {};
  const ids =
    meta.ad_platform === "google_ads"
      ? lerIdentificadoresGoogle(raw.click_identifiers ?? { gclid: click })
      : null;
  if (meta.ad_platform === "google_ads" && !ids)
    return { temAtribuicao: false, motivo: "sem_atribuicao" };

  return {
    temAtribuicao: true,
    atribuicao: {
      plataforma: meta.ad_platform,
      ...(ids ? { identificadoresGoogle: ids } : {}),
      cliqueDeOrigem: click,
      telefone: phone,
    },
  };
}

export const UTM_SOURCES_DA_META: ReadonlySet<string> = new Set([
  "meta",
  "facebook",
  "fb",
  "instagram",
  "ig",
]);

function utmOfMeta(value: unknown): boolean {
  return typeof value === "string" && UTM_SOURCES_DA_META.has(value.trim().toLowerCase());
}
