


export const BOLSO_ESCRITA_LIBERADA = "mcp_externo_escrita";

/** A conexão do servidor COMPARTILHADO da organização (`../carregar.ts`). */
export const CONEXAO_COMPARTILHADA = "compartilhado";


export const RECUSA_ESCRITA_NAO_LIBERADA = "escrita_nao_liberada";


export interface EscritaLiberada {

  readonly conexoes: Readonly<Record<string, readonly string[]>>;
}


const NAME_OF_PROTOCOL = /^[A-Za-z0-9_-]{1,64}$/;


const WORDS_OF_ALL = new Set(["*", "all", "todos", "tudo", "qualquer", "any"]);


export function ehCuringaDeEscrita(name: unknown): boolean {
  if (typeof name !== "string") return false;
  const normalized = name.trim().toLowerCase();
  if (normalized === "") return false;
  return WORDS_OF_ALL.has(normalized) || /[*?]/.test(normalized);
}

/**
 * Os nomes VÁLIDOS e EXPLÍCITOS de uma lista crua. Descarta, sem expandir e sem
 * guardar: curinga, nome fora do protocolo, vazio, repetido e o que não é texto.
 */
function namesExplicit(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (typeof item !== "string") continue;
    const name = item.trim();
    if (!NAME_OF_PROTOCOL.test(name)) continue;
    if (ehCuringaDeEscrita(name)) continue;
    seen.add(name);
  }
  return [...seen];
}

/**
 * A liberação registrada em `settings`, já filtrada. Bolso ausente, malformado
 * ou com curinga devolve listas vazias — e lista vazia é "nada liberado", que é …
 */
export function lerEscritaLiberada(settings: unknown): EscritaLiberada {
  if (typeof settings !== "object" || settings === null) {
    return { conexoes: {} };
  }
  const raw = (settings as Record<string, unknown>)[BOLSO_ESCRITA_LIBERADA];
  if (typeof raw !== "object" || raw === null) {
    return { conexoes: {} };
  }
  const { conexoes: connections } = raw as Record<string, unknown>;
  const byConnection: Record<string, readonly string[]> = {};
  if (typeof connections === "object" && connections !== null && !Array.isArray(connections)) {
    for (const [connection, list] of Object.entries(connections as Record<string, unknown>)) {
      const names = namesExplicit(list);


      if (names.length > 0) byConnection[connection] = names;
    }
  }
  return { conexoes: byConnection };
}


export function escritasLiberadasDaConexao(config: EscritaLiberada, connection: string): string[] {
  return [...(config.conexoes[connection] ?? [])];
}


export function escritaLiberada(
  released: readonly string[] | undefined,
  tool: string,
): boolean {
  return (released ?? []).includes(tool);
}


export function recusaDaEscritaNaoLiberada(
  tool: string,
  connection: string,
): { permitido: false; erro: string; motivo: string; mensagem: string } {
  return {
    permitido: false,
    erro: RECUSA_ESCRITA_NAO_LIBERADA,
    motivo: RECUSA_ESCRITA_NAO_LIBERADA,
    mensagem:
      `the tool "${tool}" isn't enabled for writing on this company's connection "${connection}". Don't repeat the call: complete through the conversation what doesn't depend on it and tell the customer the team will finish this action.`,
  };
}


export function mesclarEscritaLiberada(
  settings: unknown,
  entry: { conexoes?: Readonly<Record<string, readonly string[]>> },
): Record<string, unknown> {
  const current: Record<string, unknown> =
    typeof settings === "object" && settings !== null
      ? { ...(settings as Record<string, unknown>) }
      : {};

  const connections: Record<string, readonly string[]> = {};
  for (const [connection, list] of Object.entries(entry.conexoes ?? {})) {
    const names = namesExplicit(list);
    if (connection.trim() !== "" && names.length > 0) connections[connection.trim()] = names;
  }

  if (Object.keys(connections).length === 0) {
    delete current[BOLSO_ESCRITA_LIBERADA];
    return current;
  }
  return { ...current, [BOLSO_ESCRITA_LIBERADA]: { conexoes: connections } };
}


export function separarNomesDigitados(text: string): { nomes: string[]; curingas: string[] } {
  const names: string[] = [];
  const wildcards: string[] = [];
  for (const piece of text.split(/[\n,;]+/)) {
    const name = piece.trim();
    if (name === "") continue;
    if (ehCuringaDeEscrita(name)) {
      wildcards.push(name);
      continue;
    }
    names.push(name);
  }
  return { nomes: names, curingas: wildcards };
}
