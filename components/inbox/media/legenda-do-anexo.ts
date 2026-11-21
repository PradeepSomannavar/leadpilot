/** A LEGENDA SÓ EXISTE ONDE O CANAL A LEVA (#3151). */
export function anexoLevaLegenda(file: File): boolean {
  return !file.type.startsWith("audio/");
}

/**
 * O índice do anexo que leva a legenda: o PRIMEIRO que a aceita, porque é ele
 * que abre a mensagem.
 */
export function indiceDaLegenda(files: File[]): number {
  return files.findIndex(anexoLevaLegenda);
}
