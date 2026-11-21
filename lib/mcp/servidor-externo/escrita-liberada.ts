/**
 * QUAIS ferramentas de ESCRITA de um servidor MCP externo podem rodar durante o
 * atendimento (#4445) — lista EXPLÍCITA, por conexão.
 */

/** O bolso de `organizations.settings` onde a liberação mora. */
export const BOLSO_ESCRITA_LIBERADA = "mcp_externo_escrita";

/** A conexão do servidor COMPARTILHADO da organização (`../carregar.ts`). */
export const CONEXAO_COMPARTILHADA = "compartilhado";

/** O código da recusa NOMEADA de uma escrita fora da lista (#4445). */
export const RECUSA_ESCRITA_NAO_LIBERADA = "escrita_nao_liberada";

/** A liberação como o turno a lê, já sem nada inválido. */
export interface EscritaLiberada {
  /** Nomes liberados por conexão (`id do servidor` ou `compartilhado`). */
  readonly conexoes: Readonly<Record<string, readonly string[]>>;
}

/** A mesma régua do protocolo MCP (`ids.ts`): o nome que o servidor anuncia. */
const NOME_DE_PROTOCOLO = /^[A-Za-z0-9_-]{1,64}$/;

/** As palavras que significam "tudo" para quem escreve configuração à mão. */
const PALAVRAS_DE_TUDO = new Set(["*", "all", "todos", "tudo", "qualquer", "any"]);

/**
 * `true` quando o texto é uma tentativa de curinga — inclusive `erp_*`, que
 * tenta liberar uma família inteira por prefixo.
 */
export function ehCuringaDeEscrita(nome: unknown): boolean {
  if (typeof nome !== "string") return false;
  const normalizado = nome.trim().toLowerCase();
  if (normalizado === "") return false;
  return PALAVRAS_DE_TUDO.has(normalizado) || /[*?]/.test(normalizado);
}

/**
 * Os nomes VÁLIDOS e EXPLÍCITOS de uma lista crua. Descarta, sem expandir e sem
 * guardar: curinga, nome fora do protocolo, vazio, repetido e o que não é texto.
 */
function nomesExplicitos(bruto: unknown): string[] {
  if (!Array.isArray(bruto)) return [];
  const vistos = new Set<string>();
  for (const item of bruto) {
    if (typeof item !== "string") continue;
    const nome = item.trim();
    if (!NOME_DE_PROTOCOLO.test(nome)) continue;
    if (ehCuringaDeEscrita(nome)) continue;
    vistos.add(nome);
  }
  return [...vistos];
}

/**
 * A liberação registrada em `settings`, já filtrada. Bolso ausente, malformado
 * ou com curinga devolve listas vazias — e lista vazia é "nada liberado", que é …
 */
export function lerEscritaLiberada(settings: unknown): EscritaLiberada {
  if (typeof settings !== "object" || settings === null) {
    return { conexoes: {} };
  }
  const bruto = (settings as Record<string, unknown>)[BOLSO_ESCRITA_LIBERADA];
  if (typeof bruto !== "object" || bruto === null) {
    return { conexoes: {} };
  }
  const { conexoes } = bruto as Record<string, unknown>;
  const porConexao: Record<string, readonly string[]> = {};
  if (typeof conexoes === "object" && conexoes !== null && !Array.isArray(conexoes)) {
    for (const [conexao, lista] of Object.entries(conexoes as Record<string, unknown>)) {
      const nomes = nomesExplicitos(lista);
      // Conexão sem nenhum nome válido não vira entrada: `{ "x": ["*"] }` não
      // pode virar `{ "x": [] }`, senão o curinga deixa rastro de "configurado".
      if (nomes.length > 0) porConexao[conexao] = nomes;
    }
  }
  return { conexoes: porConexao };
}

/**
 * Os nomes liberados para UMA conexão — só a lista dela, sem união com lista
 * nenhuma de fora (ver o cabeçalho).
 */
export function escritasLiberadasDaConexao(config: EscritaLiberada, conexao: string): string[] {
  return [...(config.conexoes[conexao] ?? [])];
}

/** O teste que o turno faz: esta ferramenta, nesta conexão, está liberada? */
export function escritaLiberada(
  liberadas: readonly string[] | undefined,
  ferramenta: string,
): boolean {
  return (liberadas ?? []).includes(ferramenta);
}

/**
 * A recusa NOMEADA que o modelo recebe (#4445) — ferramenta, conexão e o que
 * fazer em vez de repetir.
 */
export function recusaDaEscritaNaoLiberada(
  ferramenta: string,
  conexao: string,
): { permitido: false; erro: string; motivo: string; mensagem: string } {
  return {
    permitido: false,
    erro: RECUSA_ESCRITA_NAO_LIBERADA,
    motivo: RECUSA_ESCRITA_NAO_LIBERADA,
    mensagem:
      `the tool "${ferramenta}" isn't enabled for writing on this company's connection "${conexao}". Don't repeat the call: complete through the conversation what doesn't depend on it and tell the customer the team will finish this action.`,
  };
}

/**
 * Grava a liberação no jsonb de `settings`, preservando os outros bolsos — o
 * mesmo merge em dois níveis de `mesclarServidorMcpExterno` (`registro.ts`).
 */
export function mesclarEscritaLiberada(
  settings: unknown,
  entrada: { conexoes?: Readonly<Record<string, readonly string[]>> },
): Record<string, unknown> {
  const atual: Record<string, unknown> =
    typeof settings === "object" && settings !== null
      ? { ...(settings as Record<string, unknown>) }
      : {};

  const conexoes: Record<string, readonly string[]> = {};
  for (const [conexao, lista] of Object.entries(entrada.conexoes ?? {})) {
    const nomes = nomesExplicitos(lista);
    if (conexao.trim() !== "" && nomes.length > 0) conexoes[conexao.trim()] = nomes;
  }

  if (Object.keys(conexoes).length === 0) {
    delete atual[BOLSO_ESCRITA_LIBERADA];
    return atual;
  }
  return { ...atual, [BOLSO_ESCRITA_LIBERADA]: { conexoes } };
}

/**
 * O que o operador digitou (uma ferramenta por linha, ou separadas por vírgula)
 * virando a lista crua que `mesclarEscritaLiberada` filtra.
 */
export function separarNomesDigitados(texto: string): { nomes: string[]; curingas: string[] } {
  const nomes: string[] = [];
  const curingas: string[] = [];
  for (const pedaco of texto.split(/[\n,;]+/)) {
    const nome = pedaco.trim();
    if (nome === "") continue;
    if (ehCuringaDeEscrita(nome)) {
      curingas.push(nome);
      continue;
    }
    nomes.push(nome);
  }
  return { nomes, curingas };
}
