/**
 * O ID de uma ferramenta remota dentro de `ai_agent_versions.tool_ids` (#2147,
 * item 6) — cada agente escolhe as próprias.
 */

/** Prefixo estável: é por ele que o editor e a validação reconhecem a remota. */
export const PREFIXO_TOOL_ID_MCP_EXTERNO = "mcp_externo:";

/** O que a escolha do agente declara sobre a ferramenta remota. */
export type MarcaRemota = "leitura" | "escrita";

/** Uma escolha lida de volta de `tool_ids`. */
export interface EscolhaRemota {
  /** Nome como o servidor remoto o anuncia (`tools/list`). */
  nome: string;
  /** `true` só quando o administrador marcou a ferramenta como leitura. */
  leitura: boolean;
  /** O servidor DO AGENTE a que a escolha pertence (`ai_agent_mcp_servers.id`). */
  servidorId?: string;
}

const NOME_DE_PROTOCOLO = /^[A-Za-z0-9_-]{1,64}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function ehNomeDeProtocolo(nome: unknown): nome is string {
  return typeof nome === "string" && NOME_DE_PROTOCOLO.test(nome);
}

/** Monta o id que vai para `tool_ids` — o inverso exato de `lerToolIdRemoto`. */
export function toolIdRemoto(nome: string, marca: MarcaRemota, servidorId?: string): string {
  return servidorId
    ? `${PREFIXO_TOOL_ID_MCP_EXTERNO}${servidorId}:${marca}:${nome}`
    : `${PREFIXO_TOOL_ID_MCP_EXTERNO}${marca}:${nome}`;
}

/**
 * A escolha contida num id, ou `null` quando o id não é de ferramenta remota
 * (prefixo ausente, marca desconhecida ou nome fora do protocolo).
 */
export function lerToolIdRemoto(id: string): EscolhaRemota | null {
  if (!id.startsWith(PREFIXO_TOOL_ID_MCP_EXTERNO)) return null;
  const partes = id.slice(PREFIXO_TOOL_ID_MCP_EXTERNO.length).split(":");
  // Três partes = servidor do agente (com o id do servidor na frente); duas =
  // o servidor compartilhado da organização. Qualquer outra forma não é escolha.
  const [servidorId, marca, nome] =
    partes.length === 3 ? partes : partes.length === 2 ? [undefined, ...partes] : [];
  if (servidorId !== undefined && !UUID.test(servidorId)) return null;
  if (!ehNomeDeProtocolo(nome)) return null;
  if (marca !== "leitura" && marca !== "escrita") return null;
  return servidorId
    ? { nome: nome!, leitura: marca === "leitura", servidorId }
    : { nome: nome!, leitura: marca === "leitura" };
}

/** É um id de ferramenta remota bem formado? (`false` para ids compilados.) */
export function ehToolIdRemoto(id: string): boolean {
  return lerToolIdRemoto(id) !== null;
}

/**
 * O predicado ÚNICO de "este id pode entrar em `tool_ids`": catálogo compilado
 * OU ferramenta remota bem formada.
 */
export function toolIdAceito(id: string, catalogo: ReadonlySet<string>): boolean {
  return catalogo.has(id) || ehToolIdRemoto(id);
}

/**
 * As escolhas remotas do servidor COMPARTILHADO da organização, na ordem do
 * array e sem duplicatas de nome — a mesma ferramenta marcada leitura E escrita …
 */
export function escolhasRemotas(toolIds: readonly string[]): EscolhaRemota[] {
  const porNome = new Map<string, EscolhaRemota>();
  for (const id of toolIds) {
    const escolha = lerToolIdRemoto(id);
    if (escolha && !escolha.servidorId && !porNome.has(escolha.nome)) {
      porNome.set(escolha.nome, escolha);
    }
  }
  return [...porNome.values()];
}

/** As escolhas de UM servidor do agente, com a mesma régua de duplicata. */
export function escolhasDoServidor(toolIds: readonly string[], servidorId: string): EscolhaRemota[] {
  const porNome = new Map<string, EscolhaRemota>();
  for (const id of toolIds) {
    const escolha = lerToolIdRemoto(id);
    if (escolha?.servidorId === servidorId && !porNome.has(escolha.nome)) {
      porNome.set(escolha.nome, escolha);
    }
  }
  return [...porNome.values()];
}

/** Os ids de servidor do agente que aparecem em algum `tool_ids`. */
export function servidoresEscolhidos(toolIds: readonly string[]): Set<string> {
  const ids = new Set<string>();
  for (const id of toolIds) {
    const escolha = lerToolIdRemoto(id);
    if (escolha?.servidorId) ids.add(escolha.servidorId);
  }
  return ids;
}
