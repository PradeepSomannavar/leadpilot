
import type { Lead } from "@/lib/types/leads";


export function marcadoresDoCard(lead: Lead): string[] {
  const seenItems = new Set<string>();
  const markers: string[] = [];
  for (const marker of [
    ...lead.tags,
    ...(lead.contact_tags ?? []),
    ...(lead.conversation_tags ?? []),
  ]) {
    if (seenItems.has(marker)) continue;
    seenItems.add(marker);
    markers.push(marker);
  }
  return markers;
}


export function cardTemMarcador(lead: Lead, marker: string): boolean {
  return (
    lead.tags.includes(marker) ||
    (lead.contact_tags ?? []).includes(marker) ||
    (lead.conversation_tags ?? []).includes(marker)
  );
}


export function cardTemTodasNaMesmaCaixa(lead: Lead, markers: readonly string[]): boolean {
  if (markers.length === 0) return true;
  const boxes = [lead.tags, lead.contact_tags ?? [], lead.conversation_tags ?? []];
  return boxes.some((box) => markers.every((m) => box.includes(m)));
}
