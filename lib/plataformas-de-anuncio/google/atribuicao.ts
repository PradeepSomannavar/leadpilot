/**
 * Extrator + carimbo da atribuição de Google Ads — a partir do TEXTO da
 * mensagem, não de um payload de provider.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { estamparAtribuicaoDoContato } from "@/lib/leads/atribuicao-de-anuncio";
import type { AtribuicaoDeAnuncio } from "@/lib/leads/atribuicao-de-anuncio";
import { PADRAO_DO_REF } from "../captura-de-clique";
import { casarClickRef } from "./captura-de-clique";

/**
 * O padrão do ref subiu para `../captura-de-clique.ts` quando a captura de UTM
 * da landing page passou a usar o MESMO marcador:
 */
const PADRAO_DO_TOKEN = PADRAO_DO_REF;

/**
 * O chamador trata falhas sem derrubar o inbound. Ausência de match é o
 * caminho NORMAL:
 */
export async function extrairEEstamparAtribuicaoGoogle(
  admin: SupabaseClient,
  organizationId: string,
  contactId: string,
  texto: string | null,
): Promise<AtribuicaoDeAnuncio | null> {
  if (!texto) return null;
  const achado = PADRAO_DO_TOKEN.exec(texto);
  if (!achado) return null;

  const token = achado[1];
  // Inalcançável na prática: o grupo de captura é obrigatório no padrão, e
  // `achado` só existe se o padrão inteiro casou.
  if (!token) return null;
  const casado = await casarClickRef(admin, organizationId, token, contactId);
  if (!casado) return null;

  const { queryRaw, ...identificadores } = casado;
  const atribuicao: AtribuicaoDeAnuncio = {
    plataforma: "google_ads",
    sourceId: casado.gclid ?? casado.gbraid ?? casado.wbraid ?? null,
    // O ID real atravessa em google_ad_id; ad_id alimenta a hierarquia Meta.
    // O clique continua separado: nunca tratamos gclid como anúncio ou conta.
    adId: null,
    titulo: null,
    corpo: null,
    sourceUrl: null,
    metadadosDaCampanha: queryRaw ?? {},
    bruto: { token, click_identifiers: identificadores },
  };
  await estamparAtribuicaoDoContato(admin, organizationId, contactId, atribuicao);
  // O contato guarda o PRIMEIRO toque; um negócio novo guarda o clique que
  // de fato o originou, mesmo quando o contato já veio de outra campanha.
  return atribuicao;
}
