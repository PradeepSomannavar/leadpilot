
import { termoSemAcento } from "@/lib/inbox/termo-de-busca";


export interface DestinoDeEncaminhamento {
  id: string;
  rotulo: string;
}


export function filtrarDestinos(
  destinations: DestinoDeEncaminhamento[],
  search: string,
): DestinoDeEncaminhamento[] {
  const term = termoSemAcento(search.trim());
  if (!term) return destinations;
  return destinations.filter((destination) => termoSemAcento(destination.rotulo).includes(term));
}
