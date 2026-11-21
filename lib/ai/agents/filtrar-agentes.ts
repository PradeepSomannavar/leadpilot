/** A BUSCA DA LISTA DE AGENTES — função pura, fora do componente (#4165). */
import { termoSemAcento } from "@/lib/inbox/termo-de-busca";

/** O mínimo que a busca enxerga do agente: o nome do cartão e a descrição (#4593). */
export interface AgenteBuscavel {
  name: string;
  /**
   * Coluna `description` de `ai_agents` (`text`, nula). Opcional porque a
   * interface também serve a chamadores que só carregam o nome.
   */
  description?: string | null;
}

/** Filtra os agentes pelo termo digitado, preservando a ordem recebida. */
export function filtrarAgentes<T extends AgenteBuscavel>(agentes: T[], busca: string): T[] {
  const termo = termoSemAcento(busca.trim());
  if (!termo) return agentes;
  return agentes.filter((agente) => {
    if (termoSemAcento(agente.name).includes(termo)) return true;
    return termoSemAcento(agente.description ?? "").includes(termo);
  });
}
