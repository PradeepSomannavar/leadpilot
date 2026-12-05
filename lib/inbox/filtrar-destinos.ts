
import { termWithoutAccents } from "@/lib/inbox/termo-de-busca";


export interface ForwardingDestination {
  id: string;
  rotulo: string;
}


export function filterDestinations(
  destinations: ForwardingDestination[],
  search: string,
): ForwardingDestination[] {
  const term = termWithoutAccents(search.trim());
  if (!term) return destinations;
  return destinations.filter((destination) => termWithoutAccents(destination.rotulo).includes(term));
}
