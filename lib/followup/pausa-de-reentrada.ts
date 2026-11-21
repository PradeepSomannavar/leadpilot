/** A PAUSA ANTES DE O FLUXO DE SILÊNCIO RECOMEÇAR PARA QUEM JÁ PASSOU POR ELE. */

/** Teto da pausa: 90 dias, o mesmo do gatilho "cliente voltou". */
export const MAX_PAUSA_DE_REENTRADA_MINUTES = 90 * 24 * 60;

/** De onde a pausa conta. */
export const BASES_DA_PAUSA = ["ultima_mensagem", "ultimo_envio"] as const;
export type BaseDaPausa = (typeof BASES_DA_PAUSA)[number];

export interface FatosDaReentrada {
  /** Quando terminou a inscrição encerrada mais recente deste fluxo para o contato (ms). */
  encerradaEm: number;
  /** Quando o contato escreveu por último (ms); `null` se não se sabe. */
  ultimaMensagemEm: number | null;
}

/**
 * Até quando (ms) o contato espera antes de o fluxo recomeçar. `null` = não há
 * pausa a respeitar (sem pausa configurada, ou o contato nunca encerrou uma …
 */
export function pausaDeReentradaAte(
  fatos: FatosDaReentrada | undefined,
  pausaMinutos: number,
  base: BaseDaPausa = "ultima_mensagem",
): number | null {
  if (!fatos || !(pausaMinutos > 0)) return null;
  const referencia =
    base === "ultimo_envio"
      ? fatos.encerradaEm
      : Math.max(fatos.encerradaEm, fatos.ultimaMensagemEm ?? fatos.encerradaEm);
  return referencia + pausaMinutos * 60_000;
}

/** O contato ainda está na pausa? Inclusivo no fim: exatamente na hora, já pode entrar. */
export function emPausaDeReentrada(
  fatos: FatosDaReentrada | undefined,
  pausaMinutos: number,
  agora: Date,
  base: BaseDaPausa = "ultima_mensagem",
): boolean {
  const ate = pausaDeReentradaAte(fatos, pausaMinutos, base);
  return ate !== null && agora.getTime() < ate;
}
