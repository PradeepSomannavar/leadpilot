


export const EXTERNAL_MCP_TOOL_ID_PREFIX = "mcp_externo:";


export type RemoteMark = "leitura" | "escrita";


export interface RemoteChoice {

  nome: string;

  leitura: boolean;

  servidorId?: string;
}

const NAME_OF_PROTOCOL = /^[A-Za-z0-9_-]{1,64}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function isNameOfProtocol(name: unknown): name is string {
  return typeof name === "string" && NAME_OF_PROTOCOL.test(name);
}


export function remoteToolId(name: string, brand: RemoteMark, serverId?: string): string {
  return serverId
    ? `${EXTERNAL_MCP_TOOL_ID_PREFIX}${serverId}:${brand}:${name}`
    : `${EXTERNAL_MCP_TOOL_ID_PREFIX}${brand}:${name}`;
}


export function readRemoteToolId(id: string): RemoteChoice | null {
  if (!id.startsWith(EXTERNAL_MCP_TOOL_ID_PREFIX)) return null;
  const parts = id.slice(EXTERNAL_MCP_TOOL_ID_PREFIX.length).split(":");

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


export function isRemoteToolId(id: string): boolean {
  return readRemoteToolId(id) !== null;
}


export function isToolIdAccepted(id: string, catalog: ReadonlySet<string>): boolean {
  return catalog.has(id) || isRemoteToolId(id);
}

/**
 * As escolhas remotas do servidor COMPARTILHADO da organização, na ordem do
 * array e sem duplicatas de nome — a mesma ferramenta marcada leitura E escrita …
 */
export function remoteChoices(toolIds: readonly string[]): RemoteChoice[] {
  const byName = new Map<string, RemoteChoice>();
  for (const id of toolIds) {
    const choice = readRemoteToolId(id);
    if (choice && !choice.servidorId && !byName.has(choice.nome)) {
      byName.set(choice.nome, choice);
    }
  }
  return [...byName.values()];
}


export function serverChoices(toolIds: readonly string[], serverId: string): RemoteChoice[] {
  const byName = new Map<string, RemoteChoice>();
  for (const id of toolIds) {
    const choice = readRemoteToolId(id);
    if (choice?.servidorId === serverId && !byName.has(choice.nome)) {
      byName.set(choice.nome, choice);
    }
  }
  return [...byName.values()];
}


export function selectedServers(toolIds: readonly string[]): Set<string> {
  const ids = new Set<string>();
  for (const id of toolIds) {
    const choice = readRemoteToolId(id);
    if (choice?.servidorId) ids.add(choice.servidorId);
  }
  return ids;
}
