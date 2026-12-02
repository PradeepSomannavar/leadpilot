
import { rotuloDoContato, type ContatoNomeavel } from "@/lib/contacts/rotulo-do-contato";
import { termoSemAcento } from "@/lib/inbox/termo-de-busca";


export interface NegocioBuscavel {
  title: string | null;
  contact: ContatoNomeavel | null;
}


export function filtrarNegocios<T extends NegocioBuscavel>(deals: T[], search: string): T[] {
  const term = termoSemAcento(search.trim());
  if (!term) return deals;
  return deals.filter(
    (deal) =>
      termoSemAcento(deal.title ?? "").includes(term) ||

      termoSemAcento(rotuloDoContato(deal.contact)).includes(term) ||
      (deal.contact?.phone_number ?? "").toLowerCase().includes(term),
  );
}
