
import { termWithoutAccents } from "@/lib/inbox/termo-de-busca";


export function filterOptions<T extends { label: string }>(
  options: T[],
  search: string,
): T[] {
  const term = termWithoutAccents(search.trim());
  if (!term) return options;
  return options.filter((option) => termWithoutAccents(option.label).includes(term));
}
