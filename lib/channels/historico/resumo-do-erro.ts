const LIMIT = 140;

export function resumirErroDaImportacao(error: string): string {
  const clean = error.replace(/waha/gi, "canal").replace(/\s+/g, " ").trim();
  return clean.length > LIMIT ? `${clean.slice(0, LIMIT)}…` : clean;
}
