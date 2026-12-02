
const VALID_NUMBER_STATUSES = "WORKING";

export function numeroObservadoDaSessao(input: {
  jid: string | null | undefined;
  statusAoVivo: string | null | undefined;
  gravado: string | null;
}): string | null {
  if (!input.jid) return input.gravado;
  if ((input.statusAoVivo ?? "").toUpperCase() !== VALID_NUMBER_STATUSES) {
    return input.gravado;
  }
  const number = input.jid.replace(/@.*/, "").trim();
  return number || input.gravado;
}
