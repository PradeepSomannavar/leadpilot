


export function normalizarModeloId(model: string): string[] {

  const withPrefix = (model.split(":")[0] ?? "").trim();
  const name = withPrefix.includes("/")
    ? withPrefix.slice(withPrefix.indexOf("/") + 1)
    : withPrefix;

  const candidateItems: string[] = [];
  const order = [
    model.trim(),
    withPrefix,
    withPrefix.replace(/\./g, "-"),
    name,
    name.replace(/\./g, "-"), // recorte do prefixo + hífen
  ];
  for (const c of order) {
    if (c && c.length > 0 && !candidateItems.includes(c)) candidateItems.push(c);
  }
  return candidateItems;
}
