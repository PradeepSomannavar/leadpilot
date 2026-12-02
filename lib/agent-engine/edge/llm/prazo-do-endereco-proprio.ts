


export const RECUSA_A_PARTIR_DE = "2026-10-19T00:00:00.000Z";


export function prazoLegivel(iso: string = RECUSA_A_PARTIR_DE): string {
  const [year, month, day] = iso.slice(0, 10).split("-");
  return `${day}/${month}/${year}`;
}

export type DegrauDoEnderecoProprio = "avisa" | "recusa";


export function degrauDoEnderecoProprio(
  now: Date,
  startingFrom: string = RECUSA_A_PARTIR_DE,
): DegrauDoEnderecoProprio {
  return now.getTime() >= Date.parse(startingFrom) ? "recusa" : "avisa";
}
