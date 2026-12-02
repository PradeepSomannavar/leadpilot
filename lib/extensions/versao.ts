
export function compararVersoes(a: string, b: string): number {
  const pa = a.split(".");
  const pb = b.split(".");
  for (let index = 0; index < 3; index += 1) {
    const x = pa[index] ?? "0";
    const y = pb[index] ?? "0";
    if (x.length !== y.length) return x.length - y.length;
    if (x !== y) return x < y ? -1 : 1;
  }
  return 0;
}


export function ehTrocaParaVersaoMenor(receipt: {
  from_version: string | null;
  to_version: string | null;
  version: string | null;
}): boolean {
  const destino = receipt.to_version ?? receipt.version;
  return Boolean(destino && receipt.from_version && compararVersoes(destino, receipt.from_version) < 0);
}
