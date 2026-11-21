/** OS MARCADORES QUE UM CARD TEM — as DUAS caixas, numa pergunta só. */
import type { Lead } from "@/lib/types/leads";

/**
 * Os marcadores do card: os do negócio, os do contato e os das conversas do
 * contato, sem repetição.
 */
export function marcadoresDoCard(lead: Lead): string[] {
  const vistos = new Set<string>();
  const marcadores: string[] = [];
  for (const marcador of [
    ...lead.tags,
    ...(lead.contact_tags ?? []),
    ...(lead.conversation_tags ?? []),
  ]) {
    if (vistos.has(marcador)) continue;
    vistos.add(marcador);
    marcadores.push(marcador);
  }
  return marcadores;
}

/** Este card casa com o marcador filtrado? Pergunta as três caixas. */
export function cardTemMarcador(lead: Lead, marcador: string): boolean {
  return (
    lead.tags.includes(marcador) ||
    (lead.contact_tags ?? []).includes(marcador) ||
    (lead.conversation_tags ?? []).includes(marcador)
  );
}

/** O card tem TODAS estas etiquetas NA MESMA caixa? É o modo E do filtro (#1274). */
export function cardTemTodasNaMesmaCaixa(lead: Lead, marcadores: readonly string[]): boolean {
  if (marcadores.length === 0) return true;
  const caixas = [lead.tags, lead.contact_tags ?? [], lead.conversation_tags ?? []];
  return caixas.some((caixa) => marcadores.every((m) => caixa.includes(m)));
}
