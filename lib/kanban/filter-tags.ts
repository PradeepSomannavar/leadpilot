
import { termWithoutAccents } from "@/lib/inbox/search-term";


export function filterLabels(tags: string[], search: string): string[] {
  const term = termWithoutAccents(search.trim());
  if (!term) return tags;
  return tags.filter((tag) => termWithoutAccents(tag).includes(term));
}
