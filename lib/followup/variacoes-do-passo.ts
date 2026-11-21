import { createHash } from "node:crypto";

import { colisoesNaJanela, type RecentCopy } from "@/lib/agent-engine/spinning/engine";
import type { SpinningKnobs } from "@/lib/agent-engine/spinning/defaults";

/** #4429 — AS REDAÇÕES DO PASSO DE MENSAGEM E A ROTAÇÃO ENTRE ELAS. */

/** O que o motor precisa saber de um evento da inscrição para contar envios. */
type EventoDeEnvio = { event_type?: string | null };

/** As redações do passo, na ordem em que o motor as percorre. */
export function redacoesDoPasso(config: {
  body: string;
  variacoes?: readonly string[] | null;
}): string[] {
  const extras = (config.variacoes ?? [])
    .map((redacao) => redacao.trim())
    .filter((redacao) => redacao.length > 0);
  return extras.length === 0 ? [config.body] : [config.body, ...extras];
}

/** A redação desta vez. */
export function redacaoDaVez(
  redacoes: readonly string[],
  semente: string,
  enviados: number,
): string {
  return redacoesNaOrdemDaVez(redacoes, semente, enviados)[0]!;
}

/**
 * As redações na ORDEM DESTA VEZ: a preferida da rotação primeiro, e depois as
 * seguintes na mesma volta (a última fecha o ciclo na preferida).
 */
export function redacoesNaOrdemDaVez(
  redacoes: readonly string[],
  semente: string,
  enviados: number,
): string[] {
  if (redacoes.length <= 1) return [...redacoes];
  const volta = Number.isFinite(enviados) ? Math.max(0, Math.trunc(enviados)) : 0;
  const inicio = (sementeEmUint32(semente) + volta) % redacoes.length;
  return redacoes.map((_, passo) => redacoes[(inicio + passo) % redacoes.length]!);
}

/**
 * A redação que a JANELA DE REPETIÇÃO aceita — a escolha da segunda metade da
 * #4429, e a única pergunta que este módulo responde sobre a janela.
 */
export function redacaoQuePassaNaJanela(
  redacoes: readonly string[],
  janela: readonly RecentCopy[],
  knobs: SpinningKnobs,
): string | null {
  let melhor: { redacao: string; colisoes: number } | null = null;
  for (const redacao of redacoes) {
    const colisoes = colisoesNaJanela({ candidate: redacao, window: [...janela], knobs });
    if (melhor === null || colisoes < melhor.colisoes) melhor = { redacao, colisoes };
  }
  if (melhor === null || melhor.colisoes >= knobs.repetitionThreshold) return null;
  return melhor.redacao;
}

/** Quantas mensagens esta inscrição já enviou — a volta da rotação. */
export function enviosJaFeitos(eventos: readonly EventoDeEnvio[]): number {
  let enviados = 0;
  for (const evento of eventos) if (evento.event_type === "action_sent") enviados++;
  return enviados;
}

/** O ponto de partida estável do contato. */
function sementeEmUint32(semente: string): number {
  return createHash("sha256").update(semente).digest().readUInt32BE(0);
}
