

import { agenteAtende, precisaRecuperarLegado, type FatosDoAgente } from "@/lib/ai/agents/no-ar";


export interface CandidatoDeAgente extends FatosDoAgente {
  id: string;
  priority?: number | null;
  created_at?: string | null;
  published_version_id?: string | null;
}

export interface FatosDaConversa {

  active_ai_agent_id?: string | null;

  versoesPublicadasNaSessao?: readonly string[] | null;
}

export type MotivoDoAgente =

  | "stickiness_da_conversa"
  /** A versão publicada dele atende o número em que a conversa acontece. */
  | "versao_publicada_na_sessao"
  /** Não há ambiguidade: a organização tem um agente atendendo, e é este. */
  | "unico_da_organizacao"
  /** Dois ou mais agentes e nenhum vínculo com a conversa. */
  | "indefinido";

export interface AgenteDaConversa<T> {
  agente: T | null;
  motivo: MotivoDoAgente;
}


function engineOrder(a: CandidatoDeAgente, b: CandidatoDeAgente): number {
  const priorityA = a.priority ?? 0;
  const priorityB = b.priority ?? 0;
  if (priorityA !== priorityB) return priorityB - priorityA;
  const birthA = a.created_at ?? "";
  const birthB = b.created_at ?? "";
  if (birthA === birthB) return 0;
  return birthA < birthB ? -1 : 1;
}

export function resolverAgenteDaConversa<T extends CandidatoDeAgente>(
  candidateItems: readonly T[],
  conversation: FatosDaConversa | null,
): AgenteDaConversa<T> {
  // This reader selects configuration for sentiment, never permission to send.
  // Keep the unique legacy threshold while its publication is being recovered.
  const serve = candidateItems.filter((c) => agenteAtende(c) || precisaRecuperarLegado(c));

  const attached = conversation?.active_ai_agent_id ?? null;
  if (attached !== null) {
    const owner = serve.find((c) => c.id === attached);
    if (owner !== undefined) return { agente: owner, motivo: "stickiness_da_conversa" };
  }

  const versions = conversation?.versoesPublicadasNaSessao ?? null;
  if (versions !== null && versions.length > 0) {
    const inSession = serve
      .filter((c) => c.published_version_id != null && versions.includes(c.published_version_id))
      .sort(engineOrder);
    const first = inSession[0];
    if (first !== undefined) {
      return { agente: first, motivo: "versao_publicada_na_sessao" };
    }
  }

  const unique = serve[0];
  if (serve.length === 1 && unique !== undefined) {
    return { agente: unique, motivo: "unico_da_organizacao" };
  }

  return { agente: null, motivo: "indefinido" };
}
