/**
 * "JÁ EXISTE UM AGENTE COM ESSE NOME" — o `23505` de UM índice, reconhecido num
 * lugar só (issue #3952).
 */

/** O índice que esta régua reconhece. */
export const INDICE_NOME_DE_AGENTE = "ai_agents_name_unique";

/** O código estável da recusa (também em `lib/api/errors.ts`). */
export const CODIGO_NOME_DE_AGENTE_EM_USO = "agent_name_taken";

/** A frase em português — a CHAVE do dicionário. `traduzir`/`t` resolvem o resto. */
export const NOME_DE_AGENTE_EM_USO = "An agent with this name already exists.";

/**
 * O complemento do "Salvar rascunho": o rascunho entrou, o nome do cadastro não.
 * Também é CHAVE do dicionário — o formulário traduz;
 */
export const RASCUNHO_SALVO_NOME_NAO_MUDOU = "The draft was saved; the agent's name did not change.";

type ErroDoBanco = {
  code?: unknown;
  message?: unknown;
  details?: unknown;
  hint?: unknown;
};

function textosDoErro(erro: unknown): string[] {
  if (!erro || typeof erro !== "object") return [];
  const { message, details, hint } = erro as ErroDoBanco;
  return [message, details, hint].filter((t): t is string => typeof t === "string" && t.length > 0);
}

/** A recusa é "este nome já existe nesta organização"? */
export function ehNomeDeAgenteRepetido(erro: unknown): boolean {
  if (!erro || typeof erro !== "object") return false;
  const { code } = erro as ErroDoBanco;
  if (code !== "23505") return false;

  const textos = textosDoErro(erro);
  if (textos.some((texto) => texto.includes(INDICE_NOME_DE_AGENTE))) return true;

  // Caminho de reserva: o `details` nomeia as COLUNAS do índice vencedor —
  // `Key (organization_id, name)=(…) already exists.`. Só casa o par
  return textos.some((texto) =>
    /^Key \((organization_id, name|name, organization_id)\)=/.test(texto.trim()),
  );
}
