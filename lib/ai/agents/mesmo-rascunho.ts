


export function textoEstavel(value: unknown): string {
  return JSON.stringify(canonical(value));
}

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value === null || typeof value !== "object") return value;
  const entries = Object.entries(value as Record<string, unknown>)
    // `null` e `undefined` saem: "não informado" e "informado como vazio" são a
    // mesma intenção no que vai para o banco, e é justamente onde o servidor
    // completa o que a tela não mandou.
    .filter(([, v]) => v !== null && v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return Object.fromEntries(entries.map(([key, v]) => [key, canonical(v)]));
}


export function mesmoRascunho(a: unknown, b: unknown): boolean {
  return textoEstavel(a) === textoEstavel(b);
}
