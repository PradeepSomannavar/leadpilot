
import type { LlmResolveOverride } from "../edge/llm/credentials";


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
  agent: AgenteParaAux | null,
): AuxModelArgs {
  if (configuredModel !== undefined) return { model: configuredModel };
  const agentModel = agent?.model;
  if (agentModel === undefined) return {};
  return {
    model: agentModel,
    ...(agent !== null
      ? { llmOverride: { provider: agent.provider, credentialId: agent.credentialId } }
      : {}),
  };
}
