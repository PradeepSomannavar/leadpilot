/** A PODA DO ARQUIVO DE WEBHOOKS. */
import type { SupabaseClient } from "@supabase/supabase-js";

import { logger } from "@/lib/logger";
import { RETENCAO_TETO_DIAS } from "@/lib/retencao/politica";

/** Quantas linhas cada rodada esvazia. Ver o cabeçalho: lote pequeno é o ponto. */
export const LOTE_PADRAO = 500;

export interface ResultadoDaPoda {
  /** Linhas que perderam o corpo nesta rodada. */
  esvaziadas: number;
  /** Linhas apagadas de vez (velhas demais até para o índice forense). */
  apagadas: number;
  /** `true` quando o lote encheu — ainda há trabalho para a próxima rodada. */
  temMais: boolean;
}

/**
 * O DELETE das linhas velhas foi recusado, e o que o passo 1 já esvaziou vem
 * PRESO na exceção (issue #1769).
 */
export class ErroAoApagarLinhasVelhas extends Error {
  /** O que a rodada JÁ tinha esvaziado antes de o DELETE ser recusado. */
  readonly parcial: ResultadoDaPoda;

  constructor(mensagem: string, parcial: ResultadoDaPoda) {
    super(mensagem);
    this.name = "ErroAoApagarLinhasVelhas";
    this.parcial = parcial;
  }
}

function limiteEm(dias: number): string {
  // Defesa em profundidade (issue #2612): quem LÊ os dois knobs é
  // `diasDeRetencao` em `lib/env.ts`, que já reduz ao teto com aviso no boot …
  return new Date(Date.now() - Math.min(dias, RETENCAO_TETO_DIAS) * 86_400_000).toISOString();
}

/** Esvazia o corpo das linhas velhas e apaga as velhas demais. */
export async function podarArquivoDeWebhooks(
  admin: SupabaseClient,
  opcoes: { diasComCorpo: number; diasParaApagar: number; lote?: number },
): Promise<ResultadoDaPoda> {
  const lote = opcoes.lote ?? LOTE_PADRAO;

  // `archived_at is null` é o que torna a rodada IDEMPOTENTE: linha já esvaziada
  // não volta a ser escolhida, então rodar duas vezes seguidas não custa nada e …
  const { data: alvos, error: erroBusca } = await admin
    .from("webhook_events_log")
    .select("id,received_at")
    .is("archived_at", null)
    .lt("received_at", limiteEm(opcoes.diasComCorpo))
    .order("received_at", { ascending: true })
    .limit(lote);

  if (erroBusca) {
    logger.warn("[retencao-webhook] não consegui escolher as linhas", {
      detail: erroBusca.message.slice(0, 160),
    });
    return { esvaziadas: 0, apagadas: 0, temMais: false };
  }

  const linhas = (alvos ?? []) as { id: string; received_at: string }[];
  // O corte é a data da ÚLTIMA linha do lote — as linhas vêm da mais velha para
  // a mais nova, então tudo até ela é o lote inteiro e nada além dele.
  const corte = linhas.length > 0 ? (linhas[linhas.length - 1]?.received_at ?? null) : null;
  let esvaziadas = 0;

  if (corte !== null) {
    const { data: esvaziadasRows, error: erroUpdate } = await admin
      .from("webhook_events_log")
      .update({
        raw_body: null,
        payload_parsed: null,
        headers: null,
        // O carimbo é o que diz "o corpo existiu e foi descartado" — sem ele,
        // NULL se confundiria com "nunca teve corpo", e a próxima pessoa a …
        archived_at: new Date().toISOString(),
      })
      // O MESMO predicado da escolha, e por isso continua idempotente: linha já
      // esvaziada não volta a ser escolhida nem a ser escrita.
      .is("archived_at", null)
      .lte("received_at", corte)
      .select("id");

    if (erroUpdate) {
      logger.warn("[retencao-webhook] não consegui esvaziar o lote", {
        detail: erroUpdate.message.slice(0, 160),
      });
    } else {
      // Contar o que VOLTOU, e não o que se pediu: o empate de instante pode
      // levar algumas linhas a mais, e o número que a rodada reporta tem de ser …
      esvaziadas = (esvaziadasRows ?? []).length;
    }
  }

  // Só depois do horizonte longo. Aqui a linha já não tem corpo há muito tempo,
  // então o que se perde é o registro de que um evento existiu — aceitável …
  const { data: apagadasRows, error: erroDelete } = await admin
    .from("webhook_events_log")
    .delete()
    .lt("received_at", limiteEm(opcoes.diasParaApagar))
    .select("id")
    // O `order` ANTES do `limit` (issue #1769), na MESMA coluna e na MESMA
    // direção da poda irmã (`webhook_lead_captures`, #1721) e da décima poda do
    // `data-retention`: `id` ASCENDENTE. Duas propriedades, e as duas
    // importam.
    //
    // A PRIMEIRA é o que o PostgREST 12.2 exige: `limit` sem `order` num
    // DELETE volta 400 PGRST109 (medido pelo mantenedor no v12.2.12), e sem
    // esta linha esta poda nunca apaga nada em nenhum clone novo. Para esta
    // tabela, cujo arquivo é 468 MB de um banco de 545 MB, isso é a diferença
    // entre o banco deixar de crescer e ele continuar crescendo ~23 MB/dia sem
    // teto — em silêncio, porque o erro vivia num `warn`.
    //
    // A SEGUNDA é a drenagem: sem ordem o banco devolve um subconjunto
    // ARBITRÁRIO dentro de `lt(received_at, limite)`, então duas rodadas com o
    // mesmo backlog não apagam as mesmas linhas e a sequência de lotes deixa
    // de ser reproduzível. A coluna é `id` e não `received_at` pela mesma razão
    // das irmãs: é a chave primária, logo a ordem é estável — `received_at`
    // muda de valor conforme entra linha nova, e a ordem junto.
    .order("id")
    .limit(lote);

  if (erroDelete) {
    // A falha SOBE — o mesmo caminho de `podarHistoricoDeCaptacao`
    // (`lib/webhooks/retencao-da-captacao.ts`, #1721) e de `drenar` …
    throw new ErroAoApagarLinhasVelhas(`webhook_events_log: ${erroDelete.message}`, {
      esvaziadas,
      apagadas: 0,
      // `temMais` olha o que a BUSCA escolheu, e não o que o DELETE apaga:
      temMais: linhas.length >= lote,
    });
  }

  return {
    esvaziadas,
    apagadas: (apagadasRows ?? []).length,
    // Lote cheio = ainda há fila. Quem chama pode usar isto para saber que a
    // poda ainda não alcançou o estado estável — útil no primeiro dia, quando …
    temMais: linhas.length >= lote,
  };
}
