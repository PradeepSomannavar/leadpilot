
import { termoSemAcento } from "@/lib/inbox/termo-de-busca";


export function filtrarOpcoes<T extends { label: string }>(
  options: T[],
  search: string,
): T[] {
  const term = termoSemAcento(search.trim());
  if (!term) return options;
  return options.filter((option) => termoSemAcento(option.label).includes(term));
}
