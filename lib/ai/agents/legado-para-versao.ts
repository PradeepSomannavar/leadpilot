/**
 * A ponte do corpo LEGADO para o formato de versão — o que faz deixar de criar
 * `rag_bot` (issue #1357).
 */
import type { VersionInput } from "@/lib/ai/agents/validation";

/** Provedor adotado quando o `model` legado não traz barra. */
const PROVEDOR_PADRAO = "anthropic";

/**
 * Do formato legado (`ai_agents.system_prompt` + `ai_agents.model`) ao `version`
 * que o caminho único exige.
 */
export function corpoLegadoParaVersao(
  origem: { system_prompt: string | null; model?: string | null },
): Partial<VersionInput> {
  const bruto = origem.model?.trim() || `${PROVEDOR_PADRAO}/claude-sonnet-4-6`;
  const corte = bruto.indexOf("/");
  return {
    system_prompt: origem.system_prompt?.trim() || "",
    provider: (corte > 0 ? bruto.slice(0, corte) : PROVEDOR_PADRAO) as VersionInput["provider"],
    model: corte > 0 ? bruto.slice(corte + 1) : bruto,
    credential_id: null,
    channel_session_id: null,
  };
}

/**
 * O MESMO resultado, já no corpo que `agentMcpCreateSchema` aceita — é o que o
 * Modo A da API e a duplicação legada mandam para o caminho único.
 */
export function corpoLegadoComoCorpoDeCriacao(
  origem: {
    system_prompt: string | null;
    model?: string | null;
    name: string;
    description?: string | null;
    priority?: number;
  },
) {
  return {
    name: origem.name,
    description: origem.description ?? undefined,
    priority: origem.priority ?? 0,
    version: corpoLegadoParaVersao(origem),
  };
}
