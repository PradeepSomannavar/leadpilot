import type { ConversationsFilters } from "@/hooks/inbox/useConversationsRealtime";


export function filtrosAuxiliaresAtivos(filters: ConversationsFilters): string[] {
  const activeItems: string[] = [];
  if (filters.unread) activeItems.push("Unread");
  if (filters.search) activeItems.push("Search");
  if (filters.tag) activeItems.push("Tag");
  if (filters.channel_session_id) activeItems.push("Channel");
  if (filters.is_group) activeItems.push("Groups");


  if (filters.assigned_to && filters.assigned_to !== "me" && filters.assigned_to !== "unassigned") {
    activeItems.push("Agent");
  }
  return activeItems;
}
