import type { SupabaseClient } from "@supabase/supabase-js";

import { lerPainelDaAssinatura, type DadosDoPainel } from "@/lib/cobranca/painel";
import { logger } from "@/lib/logger";
import type { TipoDeSuspensao } from "@/lib/organizacao/operante";

/** O que o hub de conta suspensa mostra (spec da cobrança §9, §7d.5): */
export function oQueOHubMostra(o: {
  administra: boolean;
  tipo: TipoDeSuspensao | null;
  cobrancaLigada: boolean;
  temAssinatura: boolean;
}): "pagamento" | "contato" | "avise_o_admin" {
  if (!o.administra) return "avise_o_admin";
  return o.tipo === "cobranca" && o.cobrancaLigada && o.temAssinatura ? "pagamento" : "contato";
}

/**
 * O painel do hub, ou null quando a leitura falha: o hub é a única tela de uma
 * empresa suspensa, e Sair e os pedidos de LGPD (que têm prazo) moram nela.
 */
export async function lerPainelDoHub(admin: SupabaseClient, orgId: string): Promise<DadosDoPainel | null> {
  try {
    return await lerPainelDaAssinatura(admin, orgId);
  } catch (e) {
    logger.error("cobranca: painel do hub ilegível; o hub segue sem o botão de pagar", {
      organizationId: orgId,
      erro: e instanceof Error ? e.name : "desconhecido",
    });
    return null;
  }
}
