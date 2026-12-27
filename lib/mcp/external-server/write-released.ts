


export const WRITE_ALLOWLIST_SETTINGS_KEY = "mcp_externo_escrita";

/** A conexão do servidor COMPARTILHADO da organização (`../carregar.ts`). */
export const SHARED_CONNECTION = "compartilhado";


export const WRITE_NOT_ALLOWED_REJECTION = "escrita_nao_liberada";


export interface WriteAllowlist {

  readonly conexoes: Readonly<Record<string, readonly string[]>>;
}


const NAME_OF_PROTOCOL = /^[A-Za-z0-9_-]{1,64}$/;


const WORDS_OF_ALL = new Set(["*", "all", "todos", "tudo", "qualquer", "any"]);


export function isWriteWildcard(name: unknown): boolean {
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
    if (isWriteWildcard(name)) continue;
    seen.add(name);
  }
  return [...seen];
}

/**
 * A liberação registrada em `settings`, já filtrada. Bolso ausente, malformado
 * ou com curinga devolve listas vazias — e lista vazia é "nada liberado", que é …
 */
export function readWriteAllowlist(settings: unknown): WriteAllowlist {
  if (typeof settings !== "object" || settings === null) {
    return { conexoes: {} };
  }
  const raw = (settings as Record<string, unknown>)[WRITE_ALLOWLIST_SETTINGS_KEY];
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


export function connectionWriteAllowlist(config: WriteAllowlist, connection: string): string[] {
  return [...(config.conexoes[connection] ?? [])];
}


export function isWriteAllowed(
  released: readonly string[] | undefined,
  tool: string,
): boolean {
  return (released ?? []).includes(tool);
}


export function writeNotAllowedRejection(
  tool: string,
  connection: string,
): { permitido: false; erro: string; motivo: string; mensagem: string } {
  return {
    permitido: false,
    erro: WRITE_NOT_ALLOWED_REJECTION,
    motivo: WRITE_NOT_ALLOWED_REJECTION,
    mensagem:
      `the tool "${tool}" isn't enabled for writing on this company's connection "${connection}". Don't repeat the call: complete through the conversation what doesn't depend on it and tell the customer the team will finish this action.`,
  };
}


export function mergeWriteAllowlist(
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
    delete current[WRITE_ALLOWLIST_SETTINGS_KEY];
    return current;
  }
  return { ...current, [WRITE_ALLOWLIST_SETTINGS_KEY]: { conexoes: connections } };
}


export function splitEnteredNames(text: string): { nomes: string[]; curingas: string[] } {
  const names: string[] = [];
  const wildcards: string[] = [];
  for (const piece of text.split(/[\n,;]+/)) {
    const name = piece.trim();
    if (name === "") continue;
    if (isWriteWildcard(name)) {
      wildcards.push(name);
      continue;
    }
    names.push(name);
  }
  return { nomes: names, curingas: wildcards };
}
