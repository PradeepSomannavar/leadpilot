
import type { VersionInput } from "@/lib/ai/agents/validation";


const DEFAULT_PROVIDER = "anthropic";


export function corpoLegadoParaVersao(
  origin: { system_prompt: string | null; model?: string | null },
): Partial<VersionInput> {
  const raw = origin.model?.trim() || `${DEFAULT_PROVIDER}/claude-sonnet-4-6`;
  const cutoff = raw.indexOf("/");
  return {
    system_prompt: origin.system_prompt?.trim() || "",
    provider: (cutoff > 0 ? raw.slice(0, cutoff) : DEFAULT_PROVIDER) as VersionInput["provider"],
    model: cutoff > 0 ? raw.slice(cutoff + 1) : raw,
    credential_id: null,
    channel_session_id: null,
  };
}


export function corpoLegadoComoCorpoDeCriacao(
  origin: {
    system_prompt: string | null;
    model?: string | null;
    name: string;
    description?: string | null;
    priority?: number;
  },
) {
  return {
    name: origin.name,
    description: origin.description ?? undefined,
    priority: origin.priority ?? 0,
    version: corpoLegadoParaVersao(origin),
  };
}
