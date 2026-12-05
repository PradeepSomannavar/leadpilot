import { termWithoutAccents } from "@/lib/inbox/termo-de-busca";

export interface SearchableCall {
  titulo: string;
  telefone: string | null;
}

export function filterCalls<T extends SearchableCall>(calls: T[], search: string): T[] {
  const term = termWithoutAccents(search.trim());
  if (!term) return calls;
  return calls.filter(
    (call) =>
      termWithoutAccents(call.titulo).includes(term) || (call.telefone ?? "").includes(term),
  );
}
