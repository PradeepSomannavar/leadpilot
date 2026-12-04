


export const PREFIXO_TOOL_ID_MCP_EXTERNO = "mcp_externo:";


export type MarcaRemota = "leitura" | "escrita";


export interface EscolhaRemota {

  nome: string;

  leitura: boolean;

  servidorId?: string;
}

const NAME_OF_PROTOCOL = /^[A-Za-z0-9_-]{1,64}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function isNameOfProtocol(name: unknown): name is string {
  return typeof name === "string" && NAME_OF_PROTOCOL.test(name);
}


export function toolIdRemoto(name: string, brand: MarcaRemota, serverId?: string): string {
  return serverId
    ? `${PREFIXO_TOOL_ID_MCP_EXTERNO}${serverId}:${brand}:${name}`
    : `${PREFIXO_TOOL_ID_MCP_EXTERNO}${brand}:${name}`;
}


export function lerToolIdRemoto(id: string): EscolhaRemota | null {
  if (!id.startsWith(PREFIXO_TOOL_ID_MCP_EXTERNO)) return null;
  const parts = id.slice(PREFIXO_TOOL_ID_MCP_EXTERNO.length).split(":");

  // o servidor compartilhado da organização. Qualquer outra forma não é escolha.
  const [serverId, brand, name] =
    parts.length === 3 ? parts : parts.length === 2 ? [undefined, ...parts] : [];
  if (serverId !== undefined && !UUID.test(serverId)) return null;
  if (!isNameOfProtocol(name)) return null;
  if (brand !== "leitura" && brand !== "escrita") return null;
  return serverId
    ? { nome: name!, leitura: brand === "leitura", servidorId: serverId }
    : { nome: name!, leitura: brand === "leitura" };
}


export function ehToolIdRemoto(id: string): boolean {
  return lerToolIdRemoto(id) !== null;
}


export function toolIdAceito(id: string, catalog: ReadonlySet<string>): boolean {
  return catalog.has(id) || ehToolIdRemoto(id);
}

/**
 * As escolhas remotas do servidor COMPARTILHADO da organização, na ordem do
 * array e sem duplicatas de nome — a mesma ferramenta marcada leitura E escrita …
 */
export function escolhasRemotas(toolIds: readonly string[]): EscolhaRemota[] {
  const byName = new Map<string, EscolhaRemota>();
  for (const id of toolIds) {
    const choice = lerToolIdRemoto(id);
    if (choice && !choice.servidorId && !byName.has(choice.nome)) {
      byName.set(choice.nome, choice);
    }
  }
  return [...byName.values()];
}


export function escolhasDoServidor(toolIds: readonly string[], serverId: string): EscolhaRemota[] {
  const byName = new Map<string, EscolhaRemota>();
  for (const id of toolIds) {
    const choice = lerToolIdRemoto(id);
    if (choice?.servidorId === serverId && !byName.has(choice.nome)) {
      byName.set(choice.nome, choice);
    }
  }
  return [...byName.values()];
}


export function servidoresEscolhidos(toolIds: readonly string[]): Set<string> {
  const ids = new Set<string>();
  for (const id of toolIds) {
    const choice = lerToolIdRemoto(id);
    if (choice?.servidorId) ids.add(choice.servidorId);
  }
  return ids;
}
