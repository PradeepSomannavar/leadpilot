/** QUANDO A RECUSA POR ENDEREÇO PRÓPRIO SEM CHAVE DA EMPRESA PASSA A VALER. */

/**
 * O dia em que a recusa passa a valer, em ISO (UTC). São ~30 dias a partir da
 * versão que leva o aviso (19/09/2026) — prazo declarado, não medido:
 */
export const RECUSA_A_PARTIR_DE = "2026-10-19T00:00:00.000Z";

/** Como a data aparece para quem lê o aviso na Central e em Execuções. */
export function prazoLegivel(iso: string = RECUSA_A_PARTIR_DE): string {
  const [ano, mes, dia] = iso.slice(0, 10).split("-");
  return `${dia}/${mes}/${ano}`;
}

export type DegrauDoEnderecoProprio = "avisa" | "recusa";

/**
 * A pergunta inteira, pura e sem I/O: neste instante, a combinação "endereço
 * próprio da empresa + chave da instalação" é avisada ou recusada?
 */
export function degrauDoEnderecoProprio(
  agora: Date,
  aPartirDe: string = RECUSA_A_PARTIR_DE,
): DegrauDoEnderecoProprio {
  return agora.getTime() >= Date.parse(aPartirDe) ? "recusa" : "avisa";
}
