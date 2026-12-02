


export const MAX_PAUSA_DE_REENTRADA_MINUTES = 90 * 24 * 60;


export const BASES_DA_PAUSA = ["ultima_mensagem", "ultimo_envio"] as const;
export type BaseDaPausa = (typeof BASES_DA_PAUSA)[number];

export interface FatosDaReentrada {

  encerradaEm: number;

  ultimaMensagemEm: number | null;
}


export function pausaDeReentradaAte(
  facts: FatosDaReentrada | undefined,
  pauseMinutes: number,
  base: BaseDaPausa = "ultima_mensagem",
): number | null {
  if (!facts || !(pauseMinutes > 0)) return null;
  const reference =
    base === "ultimo_envio"
      ? facts.encerradaEm
      : Math.max(facts.encerradaEm, facts.ultimaMensagemEm ?? facts.encerradaEm);
  return reference + pauseMinutes * 60_000;
}


export function emPausaDeReentrada(
  factsLocal: FatosDaReentrada | undefined,
  pauseMinutesLocal: number,
  now: Date,
  base: BaseDaPausa = "ultima_mensagem",
): boolean {
  const until = pausaDeReentradaAte(factsLocal, pauseMinutesLocal, base);
  return until !== null && now.getTime() < until;
}
