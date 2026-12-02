export function anexoLevaLegenda(file: File): boolean {
  return !file.type.startsWith("audio/");
}

export function indiceDaLegenda(files: File[]): number {
  return files.findIndex(anexoLevaLegenda);
}
