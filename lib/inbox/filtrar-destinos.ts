/** QUEM APARECE NA LISTA DE DESTINOS DO ENCAMINHAMENTO — a régua da busca. */
import { termoSemAcento } from "@/lib/inbox/termo-de-busca";

/** O que a lista oferece: a conversa e o rótulo já resolvido por `rotuloDoContato`. */
export interface DestinoDeEncaminhamento {
  id: string;
  rotulo: string;
}

/** Filtra os destinos pelo termo digitado, preservando a ordem recebida. */
export function filtrarDestinos(
  destinos: DestinoDeEncaminhamento[],
  busca: string,
): DestinoDeEncaminhamento[] {
  const termo = termoSemAcento(busca.trim());
  if (!termo) return destinos;
  return destinos.filter((destino) => termoSemAcento(destino.rotulo).includes(termo));
}
