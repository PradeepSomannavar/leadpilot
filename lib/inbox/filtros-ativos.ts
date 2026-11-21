import type { ConversationsFilters } from "@/hooks/inbox/useConversationsRealtime";

/** Quais filtros AUXILIARES estão ligados, em palavras que o operador reconhece. */
export function filtrosAuxiliaresAtivos(filters: ConversationsFilters): string[] {
  const ativos: string[] = [];
  if (filters.unread) ativos.push("Unread");
  if (filters.search) ativos.push("Search");
  if (filters.tag) ativos.push("Tag");
  if (filters.channel_session_id) ativos.push("Channel");
  if (filters.is_group) ativos.push("Groups");
  // O atendente escolhido pelo gerente. `me` e `unassigned` são a ABA (Minhas e
  // a antiga Fila), não um filtro ligado por cima dela.
  if (filters.assigned_to && filters.assigned_to !== "me" && filters.assigned_to !== "unassigned") {
    ativos.push("Agent");
  }
  return ativos;
}
