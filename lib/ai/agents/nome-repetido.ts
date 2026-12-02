


export const INDICE_NOME_DE_AGENTE = "ai_agents_name_unique";


export const CODIGO_NOME_DE_AGENTE_EM_USO = "agent_name_taken";


export const NOME_DE_AGENTE_EM_USO = "An agent with this name already exists.";


export const RASCUNHO_SALVO_NOME_NAO_MUDOU = "The draft was saved; the agent's name did not change.";

type DatabaseError = {
  code?: unknown;
  message?: unknown;
  details?: unknown;
  hint?: unknown;
};

function errorTexts(error: unknown): string[] {
  if (!error || typeof error !== "object") return [];
  const { message, details, hint } = error as DatabaseError;
  return [message, details, hint].filter((t): t is string => typeof t === "string" && t.length > 0);
}


export function ehNomeDeAgenteRepetido(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const { code } = error as DatabaseError;
  if (code !== "23505") return false;

  const texts = errorTexts(error);
  if (texts.some((text) => text.includes(INDICE_NOME_DE_AGENTE))) return true;

  // Caminho de reserva: o `details` nomeia as COLUNAS do índice vencedor —
  // `Key (organization_id, name)=(…) already exists.`. Só casa o par
  return texts.some((text) =>
    /^Key \((organization_id, name|name, organization_id)\)=/.test(text.trim()),
  );
}
