import type { PublishedAgentConfig } from "@/lib/agent-engine/agent/agent-config";


export function reservaDeModeloDaVersao(
  agentConfig: PublishedAgentConfig,
): { provider: string; model: string } | undefined {
  const provider = agentConfig.reserveProvider?.trim() ?? "";
  const model = agentConfig.reserveModel?.trim() ?? "";
  return provider !== "" && model !== "" ? { provider, model } : undefined;
}
