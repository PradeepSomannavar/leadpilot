import { isServiceRoleConfigured } from "@/lib/audit";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Conversation } from "@/lib/types/messaging";

import { organizationMembers, agentNames } from "./nome-do-atendente";

export type ConversationWithAgent = Conversation & {
  assigned_to_user_name?: string | null;
};

export async function withAgentName<
  T extends { assigned_to_user_id: string | null; assigned_to_user_name?: string | null },
>(orgId: string, conversations: T[]): Promise<Array<T & { assigned_to_user_name: string | null }>> {
  const ids = [...new Set(conversations.map((c) => c.assigned_to_user_id).filter((id): id is string => Boolean(id)))];
  const members =
    ids.length > 0 && isServiceRoleConfigured()
      ? await organizationMembers(createAdminClient(), orgId, ids)
      : new Set<string>();

  const inconsistentItems = conversations
    .filter((c) => c.assigned_to_user_id && members.has(c.assigned_to_user_id) && !c.assigned_to_user_name)
    .map((c) => c.assigned_to_user_id);
  const namesOfFallback =
    inconsistentItems.length > 0 ? await agentNames(orgId, inconsistentItems) : new Map<string, string | null>();

  return conversations.map((c) => ({
    ...c,
    assigned_to_user_name:
      c.assigned_to_user_id && members.has(c.assigned_to_user_id)
        ? (c.assigned_to_user_name ?? namesOfFallback.get(c.assigned_to_user_id) ?? null)
        : null,
  }));
}
