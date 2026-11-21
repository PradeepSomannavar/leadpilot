import type { PublishedAgentConfig } from "@/lib/agent-engine/agent/agent-config";

/**
 * A reserva de modelo configurada na versão publicada do agente — as duas
 * colunas `ai_agent_versions.reserve_provider` / `reserve_model`.
 */
export function reservaDeModeloDaVersao(
  agentConfig: PublishedAgentConfig,
): { provider: string; model: string } | undefined {
  const provider = agentConfig.reserveProvider?.trim() ?? "";
  const model = agentConfig.reserveModel?.trim() ?? "";
  return provider !== "" && model !== "" ? { provider, model } : undefined;
}
