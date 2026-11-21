/** A SUGESTÃO DE ETIQUETA DO LOTE — função pura, fora do componente (#4166). */
import { termoSemAcento } from "@/lib/inbox/termo-de-busca";

/** Filtra as etiquetas existentes pelo que está sendo digitado no campo. */
export function filtrarEtiquetas(etiquetas: string[], busca: string): string[] {
  const termo = termoSemAcento(busca.trim());
  if (!termo) return etiquetas;
  return etiquetas.filter((etiqueta) => termoSemAcento(etiqueta).includes(termo));
}
