


export const REJECT_FROM = "2026-10-19T00:00:00.000Z";


export function readableDeadline(iso: string = REJECT_FROM): string {
  const [year, month, day] = iso.slice(0, 10).split("-");
  return `${day}/${month}/${year}`;
}

export type CustomEndpointPhase = "avisa" | "recusa";


export function customEndpointPhase(
  now: Date,
  startingFrom: string = REJECT_FROM,
): CustomEndpointPhase {
  return now.getTime() >= Date.parse(startingFrom) ? "recusa" : "avisa";
}
