/** QUEM APARECE NA BUSCA DE NEGÓCIO DA NOVA PROPOSTA: a régua da busca. */
import { rotuloDoContato, type ContatoNomeavel } from "@/lib/contacts/rotulo-do-contato";
import { termoSemAcento } from "@/lib/inbox/termo-de-busca";

/** O que a busca lê de cada negócio: o título e o contato. */
export interface NegocioBuscavel {
  title: string | null;
  contact: ContatoNomeavel | null;
}

/** Filtra os negócios pelo termo digitado, preservando a ordem recebida. */
export function filtrarNegocios<T extends NegocioBuscavel>(negocios: T[], busca: string): T[] {
  const termo = termoSemAcento(busca.trim());
  if (!termo) return negocios;
  return negocios.filter(
    (negocio) =>
      termoSemAcento(negocio.title ?? "").includes(termo) ||
      // Nome único da função central: remontar a cadeia aqui vira mais uma cópia.
      termoSemAcento(rotuloDoContato(negocio.contact)).includes(termo) ||
      (negocio.contact?.phone_number ?? "").toLowerCase().includes(termo),
  );
}
