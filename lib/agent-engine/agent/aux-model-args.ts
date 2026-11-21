/** De ONDE o classificador auxiliar tira modelo, provider e credencial. */
import type { LlmResolveOverride } from "../edge/llm/credentials";

/** O que o turno sabe do agente publicado — só o que esta decisão consulta. */
export interface AgenteParaAux {
  model?: string | undefined;
  provider: string;
  credentialId: string | null;
}

export interface AuxModelArgs {
  model?: string;
  llmOverride?: LlmResolveOverride;
}

export function auxModelArgs(
  configuredModel: string | undefined,
  agente: AgenteParaAux | null,
): AuxModelArgs {
  if (configuredModel !== undefined) return { model: configuredModel };
  const agentModel = agente?.model;
  if (agentModel === undefined) return {};
  return {
    model: agentModel,
    ...(agente !== null
      ? { llmOverride: { provider: agente.provider, credentialId: agente.credentialId } }
      : {}),
  };
}
