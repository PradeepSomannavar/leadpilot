
import { contactLabel, type NameableContact } from "@/lib/contacts/rotulo-do-contato";
import { termWithoutAccents } from "@/lib/inbox/termo-de-busca";


export interface SearchableDeal {
  title: string | null;
  contact: NameableContact | null;
}


export function filterDeals<T extends SearchableDeal>(deals: T[], search: string): T[] {
  const term = termWithoutAccents(search.trim());
  if (!term) return deals;
  return deals.filter(
    (deal) =>
      termWithoutAccents(deal.title ?? "").includes(term) ||

      termWithoutAccents(contactLabel(deal.contact)).includes(term) ||
      (deal.contact?.phone_number ?? "").toLowerCase().includes(term),
  );
}
