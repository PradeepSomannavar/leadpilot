
import { contactLabel, type NameableContact } from "@/lib/contacts/rotulo-do-contato";
import { termWithoutAccents } from "@/lib/inbox/termo-de-busca";


export interface NegocioBuscavel {
  title: string | null;
  contact: NameableContact | null;
}


export function filtrarNegocios<T extends NegocioBuscavel>(deals: T[], search: string): T[] {
  const term = termWithoutAccents(search.trim());
  if (!term) return deals;
  return deals.filter(
    (deal) =>
      termWithoutAccents(deal.title ?? "").includes(term) ||

      termWithoutAccents(contactLabel(deal.contact)).includes(term) ||
      (deal.contact?.phone_number ?? "").toLowerCase().includes(term),
  );
}
