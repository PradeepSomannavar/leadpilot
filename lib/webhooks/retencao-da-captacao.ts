/** A PODA DO HISTÓRICO DE LEADS CAPTADOS. */
import type { SupabaseClient } from "@supabase/supabase-js";

import { logger } from "@/lib/logger";
import {
  interpretarRetencao,
  RETENCAO_CAPTACAO_DIAS_PADRAO,
  RETENCAO_CAPTACAO_DIAS_PISO,
} from "@/lib/retencao/politica";

/** Lote por rodada. Mesmo tamanho da poda do arquivo, pelo mesmo motivo: nunca ser dono de uma trava longa. */
export const LOTE_PADRAO_DA_CAPTACAO = 500;

export interface ResultadoDaPodaDeCaptacao {
  apagadas: number;
  /** `true` quando o lote encheu — ainda há fila para a próxima rodada. */
  temMais: boolean;
  /** Os dias de fato aplicados, depois do piso. A tela/log mostra o que VALEU. */
  diasAplicados: number;
}

export async function podarHistoricoDeCaptacao(
  admin: SupabaseClient,
  opcoes: { diasBrutos: string | undefined; lote?: number },
): Promise<ResultadoDaPodaDeCaptacao> {
  const lote = opcoes.lote ?? LOTE_PADRAO_DA_CAPTACAO;
  const politica = interpretarRetencao(opcoes.diasBrutos, {
    chave: "LEAD_CAPTURE_RETENTION_DAYS",
    padrao: RETENCAO_CAPTACAO_DIAS_PADRAO,
    piso: RETENCAO_CAPTACAO_DIAS_PISO,
  });
  // O aviso é a metade que quase se perde: sem ele, quem escreveu um número que
  // não valeu descobre pela ausência de efeito, meses depois.
  if (politica.aviso !== null) {
    logger.warn("[retencao-captacao] o valor configurado não foi usado como escrito", {
      detail: politica.aviso,
    });
  }
  const dias = politica.dias;
  const limite = new Date(Date.now() - dias * 86_400_000).toISOString();

  // `received_at` é a coluna do índice `webhook_lead_captures_poda_idx`, criado
  // com este predicado em mente (migration 0174).
  const { data, error } = await admin
    .from("webhook_lead_captures")
    .delete()
    .lt("received_at", limite)
    .select("id")
    // O `order` ANTES do `limit` (issue #1721), na MESMA coluna e na mesma
    // direção da décima poda do `data-retention`: `id` ascendente. Duas
    // propriedades, e as duas importam. A PRIMEIRA é o que o PostgREST 12.2
    // exige: `limit` sem `order` num DELETE volta 400 PGRST109, e sem esta
    // linha a poda da captação nunca apaga nada em nenhum clone novo. A
    // SEGUNDA é a drenagem: sem ordem o banco escolhe um subconjunto
    // arbitrário a cada lote, então duas rodadas com o mesmo backlog não
    // apagam as mesmas linhas e a sequência de lotes não é reproduzível.
    .order("id")
    .limit(lote);

  if (error) {
    // A falha SOBE — o mesmo caminho de `drenar`
    // (`app/api/v1/cron/data-retention/route.ts`).
    throw new Error(`webhook_lead_captures: ${error.message}`);
  }

  const apagadas = (data ?? []).length;
  return { apagadas, temMais: apagadas >= lote, diasAplicados: dias };
}
