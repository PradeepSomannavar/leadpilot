/** Quais ferramentas do turno são LEITURA de um servidor MCP externo (#2147). */
const leituras = new WeakSet<object>();

export function marcarLeituraRemota<T extends object>(ferramenta: T): T {
  leituras.add(ferramenta);
  return ferramenta;
}

export function ehLeituraRemota(ferramenta: unknown): boolean {
  return typeof ferramenta === "object" && ferramenta !== null && leituras.has(ferramenta);
}
