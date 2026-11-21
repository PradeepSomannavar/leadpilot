/**
 * "Qual agente atende ESTA conversa?" — a pergunta que faltava ao lado de
 * `lib/ai/agents/no-ar.ts`.
 */

import { agenteAtende, precisaRecuperarLegado, type FatosDoAgente } from "@/lib/ai/agents/no-ar";

/**
 * As colunas de que a régua precisa — nada além. Como em `no-ar.ts`,
 * `undefined` significa "o SELECT não pediu esta coluna", nunca "zero".
 */
export interface CandidatoDeAgente extends FatosDoAgente {
  id: string;
  priority?: number | null;
  created_at?: string | null;
  published_version_id?: string | null;
}

export interface FatosDaConversa {
  /** `conversations.active_ai_agent_id`: a stickiness gravada pelo router. */
  active_ai_agent_id?: string | null;
  /**
   * Ids das versões **publicadas** ligadas ao `channel_session_id` desta
   * conversa. Vem de uma consulta a `ai_agent_versions`;
   */
  versoesPublicadasNaSessao?: readonly string[] | null;
}

export type MotivoDoAgente =
  /** O router já tinha grudado esta conversa neste agente. */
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

/** `priority desc, created_at asc` — a cláusula de `loadPublishedAgentConfig`. */
function ordemDoMotor(a: CandidatoDeAgente, b: CandidatoDeAgente): number {
  const prioridadeA = a.priority ?? 0;
  const prioridadeB = b.priority ?? 0;
  if (prioridadeA !== prioridadeB) return prioridadeB - prioridadeA;
  const nascimentoA = a.created_at ?? "";
  const nascimentoB = b.created_at ?? "";
  if (nascimentoA === nascimentoB) return 0;
  return nascimentoA < nascimentoB ? -1 : 1;
}

export function resolverAgenteDaConversa<T extends CandidatoDeAgente>(
  candidatos: readonly T[],
  conversa: FatosDaConversa | null,
): AgenteDaConversa<T> {
  // This reader selects configuration for sentiment, never permission to send.
  // Keep the unique legacy threshold while its publication is being recovered.
  const atendem = candidatos.filter((c) => agenteAtende(c) || precisaRecuperarLegado(c));

  const grudado = conversa?.active_ai_agent_id ?? null;
  if (grudado !== null) {
    const dono = atendem.find((c) => c.id === grudado);
    if (dono !== undefined) return { agente: dono, motivo: "stickiness_da_conversa" };
  }

  const versoes = conversa?.versoesPublicadasNaSessao ?? null;
  if (versoes !== null && versoes.length > 0) {
    const naSessao = atendem
      .filter((c) => c.published_version_id != null && versoes.includes(c.published_version_id))
      .sort(ordemDoMotor);
    const primeiro = naSessao[0];
    if (primeiro !== undefined) {
      return { agente: primeiro, motivo: "versao_publicada_na_sessao" };
    }
  }

  const unico = atendem[0];
  if (atendem.length === 1 && unico !== undefined) {
    return { agente: unico, motivo: "unico_da_organizacao" };
  }

  return { agente: null, motivo: "indefinido" };
}
