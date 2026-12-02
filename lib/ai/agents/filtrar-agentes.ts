
import { termoSemAcento } from "@/lib/inbox/termo-de-busca";


export interface AgenteBuscavel {
  name: string;

  description?: string | null;
}


export function filtrarAgentes<T extends AgenteBuscavel>(agents: T[], search: string): T[] {
  const term = termoSemAcento(search.trim());
  if (!term) return agents;
  return agents.filter((agent) => {
    if (termoSemAcento(agent.name).includes(term)) return true;
    return termoSemAcento(agent.description ?? "").includes(term);
  });
}
