


export const MAX_REENTRY_PAUSE_MINUTES = 90 * 24 * 60;


export const PAUSE_BASES = ["ultima_mensagem", "ultimo_envio"] as const;
export type PauseBasis = (typeof PAUSE_BASES)[number];

export interface ReentryFacts {

  encerradaEm: number;

  ultimaMensagemEm: number | null;
}


export function reentryPauseUntil(
  facts: ReentryFacts | undefined,
  pauseMinutes: number,
  base: PauseBasis = "ultima_mensagem",
): number | null {
  if (!facts || !(pauseMinutes > 0)) return null;
  const reference =
    base === "ultimo_envio"
      ? facts.encerradaEm
      : Math.max(facts.encerradaEm, facts.ultimaMensagemEm ?? facts.encerradaEm);
  return reference + pauseMinutes * 60_000;
}


export function inReentryPause(
  factsLocal: ReentryFacts | undefined,
  pauseMinutesLocal: number,
  now: Date,
  base: PauseBasis = "ultima_mensagem",
): boolean {
  const until = reentryPauseUntil(factsLocal, pauseMinutesLocal, base);
  return until !== null && now.getTime() < until;
}
