/** O relógio da importação do histórico (#999). */

/** Passado isto, a chamada do cron não começa outra chamada ao canal. */
export const PRAZO_DA_CHAMADA_MS = 45_000;

/** Teto de UM download de mídia (o `AbortSignal` do pedido ao canal). */
export const TETO_DO_DOWNLOAD_MS = 15_000;

/** Tempo mínimo pela frente para começar uma chamada ao canal. */
export const MARGEM_PARA_CHAMADA_MS = 15_000;
