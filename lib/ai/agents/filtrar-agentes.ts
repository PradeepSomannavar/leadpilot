
import { termWithoutAccents } from "@/lib/inbox/termo-de-busca";


export interface SearchableAgent {
  name: string;

  description?: string | null;
}


export function filterAgents<T extends SearchableAgent>(agents: T[], search: string): T[] {
  const term = termWithoutAccents(search.trim());
  if (!term) return agents;
  return agents.filter((agent) => {
    if (termWithoutAccents(agent.name).includes(term)) return true;
    return termWithoutAccents(agent.description ?? "").includes(term);
  });
}
