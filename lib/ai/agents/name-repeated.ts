


export const AGENT_NAME_INDEX = "ai_agents_name_unique";


export const AGENT_NAME_IN_USE_CODE = "agent_name_taken";


export const AGENT_NAME_IN_USE = "An agent with this name already exists.";


export const DRAFT_SAVED_NAME_UNCHANGED = "The draft was saved; the agent's name did not change.";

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


export function isDuplicateAgentName(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const { code } = error as DatabaseError;
  if (code !== "23505") return false;

  const texts = errorTexts(error);
  if (texts.some((text) => text.includes(AGENT_NAME_INDEX))) return true;

  // Caminho de reserva: o `details` nomeia as COLUNAS do índice vencedor —
  // `Key (organization_id, name)=(…) already exists.`. Só casa o par
  return texts.some((text) =>
    /^Key \((organization_id, name|name, organization_id)\)=/.test(text.trim()),
  );
}
