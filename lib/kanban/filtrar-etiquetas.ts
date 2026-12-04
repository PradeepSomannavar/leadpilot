
import { termoSemAcento } from "@/lib/inbox/termo-de-busca";


export function filtrarEtiquetas(tags: string[], search: string): string[] {
  const term = termoSemAcento(search.trim());
  if (!term) return tags;
  return tags.filter((tag) => termoSemAcento(tag).includes(term));
}
