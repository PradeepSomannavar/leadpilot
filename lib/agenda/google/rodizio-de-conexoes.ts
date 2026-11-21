/** O RODÍZIO das conexões do sync do Google — sem carimbar a linha (#3695). */

/** Quantas conexões UMA rodada lê. O mesmo teto de antes (`limit(25)`). */
export const LOTE_DE_CONEXOES = 25;

/**
 * O passo do relógio. A rodada do cron é de um minuto (`* * *
 * * *` em `docker/scheduler/entrypoint.sh`);
 */
export const BUCKET_DO_RODIZIO_MS = 60_000;

export type JanelaDaRodada = {
  /** Primeiro índice da página, na ordem `id`. */
  inicio: number;
  /** Último índice, INCLUSIVO — o `range` do PostgREST é fechado nas duas pontas. */
  fim: number;
};

/** A página que ESTA rodada lê. */
export function janelaDaRodada(
  total: number | null | undefined,
  agora: Date,
  lote: number = LOTE_DE_CONEXOES,
  bucketMs: number = BUCKET_DO_RODIZIO_MS,
): JanelaDaRodada | null {
  if (typeof total !== "number" || !Number.isFinite(total) || total <= 0) return null;
  if (!Number.isFinite(lote) || lote <= 0 || !Number.isFinite(bucketMs) || bucketMs <= 0) return null;
  if (total <= lote) return null;

  const paginas = Math.ceil(total / lote);
  const bucket = Math.floor(agora.getTime() / bucketMs);
  // `((x % n) + n) % n`: instante anterior à época (relógio torto, teste com
  // data negativa) não pode virar página negativa.
  const pagina = ((bucket % paginas) + paginas) % paginas;
  const inicio = pagina * lote;
  return { inicio, fim: Math.min(inicio + lote - 1, total - 1) };
}
