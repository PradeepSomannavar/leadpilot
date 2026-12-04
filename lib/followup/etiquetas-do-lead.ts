
export function etiquetasDoLead(
  tagsOfDeal: readonly string[] | null | undefined,
  tagsOfContact: readonly string[] | null | undefined,
): string[] {
  const seen = new Set<string>();
  const tags: string[] = [];
  for (const tag of [...(tagsOfDeal ?? []), ...(tagsOfContact ?? [])]) {


    if (typeof tag !== "string" || tag === "") continue;
    if (seen.has(tag)) continue;
    seen.add(tag);
    tags.push(tag);
  }
  return tags;
}
