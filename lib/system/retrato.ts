/**
 * A IDADE DO RETRATO DO HOST — o que separa "conferi agora" de "parei de
 * conferir há horas".
 */
export const RETRATO_VELHO_APOS_MS = 30 * 60 * 1000;

/** O retrato que a tela lê é velho demais para afirmar qualquer coisa? */
export function retratoDoHostVelho(
  lastSeenAt: string | null | undefined,
  now: Date,
): boolean {
  const visto = lastSeenAt ? Date.parse(lastSeenAt) : NaN;
  if (Number.isNaN(visto)) return true;
  return now.getTime() - visto > RETRATO_VELHO_APOS_MS;
}
