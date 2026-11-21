/** A hora local do envio — ARITMÉTICA, não texto de tela. */
export function horaNoFuso(instante: Date, fuso: string): number {
  const partes = new Intl.DateTimeFormat("en-US", {
    hour: "numeric",
    hourCycle: "h23",
    timeZone: fuso,
  }).formatToParts(instante);
  return Number(partes.find((p) => p.type === "hour")?.value ?? "0");
}
