
import type { SupabaseClient } from "@supabase/supabase-js";

import { stampContactAttribution } from "@/lib/leads/atribuicao-de-anuncio";
import type { AdAttribution } from "@/lib/leads/atribuicao-de-anuncio";
import { PADRAO_DO_REF } from "../captura-de-clique";
import { casarClickRef } from "./captura-de-clique";


const DEFAULT_OF_TOKEN = PADRAO_DO_REF;


export async function extrairEEstamparAtribuicaoGoogle(
  admin: SupabaseClient,
  organizationId: string,
  contactId: string,
  text: string | null,
): Promise<AdAttribution | null> {
  if (!text) return null;
  const found = DEFAULT_OF_TOKEN.exec(text);
  if (!found) return null;

  const token = found[1];
  // Inalcançável na prática: o grupo de captura é obrigatório no padrão, e

  if (!token) return null;
  const matched = await casarClickRef(admin, organizationId, token, contactId);
  if (!matched) return null;

  const { queryRaw, ...identifiers } = matched;
  const assignment: AdAttribution = {
    plataforma: "google_ads",
    sourceId: matched.gclid ?? matched.gbraid ?? matched.wbraid ?? null,

    // O clique continua separado: nunca tratamos gclid como anúncio ou conta.
    adId: null,
    titulo: null,
    corpo: null,
    sourceUrl: null,
    metadadosDaCampanha: queryRaw ?? {},
    bruto: { token, click_identifiers: identifiers },
  };
  await stampContactAttribution(admin, organizationId, contactId, assignment);


  return assignment;
}
