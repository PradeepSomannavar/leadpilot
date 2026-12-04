import type { SupabaseClient } from "@supabase/supabase-js";

import { chatIdDaUltimaRecebida } from "@/lib/waha/ultima-recebida";

export function replyViaLastReceived(provider: string | null | undefined): boolean {
  return provider === "waha";
}

export async function lastReceivedAddress(
  client: SupabaseClient,
  args: {
    provider: string | null | undefined;
    isGroup: boolean | null | undefined;
    organizationId: string;
    conversationId: string;
    contactId: string | null | undefined;
  },
): Promise<string | null> {
  if (args.provider !== "waha" || args.isGroup) return null;
  return chatIdDaUltimaRecebida(client, {
    organizationId: args.organizationId,
    conversationId: args.conversationId,
    contactId: args.contactId ?? null,
  });
}
