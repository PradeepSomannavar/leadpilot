import type { SupabaseClient } from "@supabase/supabase-js";

import {
  CHANNEL_SESSION_REF_COLUMNS,
  DEFAULT_CHANNEL_PROVIDER,
  getAdapter,
  resolveSessionRef,
  type ChannelSessionRef,
} from "@/lib/channels";
import { lastReceivedAddress } from "@/lib/channels/latest-inbound-address";

const SESSION_HEALTHY = "WORKING";

interface ConversationToPresence {
  contact_id: string | null;
  is_group: boolean;
  group_chat_id: string | null;
  contacts: {
    phone_number: string | null;
    wa_identity: string | null;
    wa_lid: string | null;
  } | null;
  channel_sessions: (ChannelSessionRef & { status: string }) | null;
}

export interface TypingIndicatorInput {
  organizationId: string;
  conversationId: string;
}

export async function signalTyping(
  supabase: SupabaseClient,
  input: TypingIndicatorInput,
): Promise<void> {
  const { data } = await supabase
    .from("conversations")
    .select(
      `contact_id, is_group, group_chat_id, contacts:contact_id(phone_number, wa_identity, wa_lid), ` +
        `channel_sessions:channel_session_id(${CHANNEL_SESSION_REF_COLUMNS}, status)`,
    )
    .eq("id", input.conversationId)
    .eq("organization_id", input.organizationId)
    .maybeSingle();

  const conversation = data as unknown as ConversationToPresence | null;
  if (!conversation) return;

  const session = conversation.channel_sessions;
  if (!session || session.status !== SESSION_HEALTHY) return;

  const adapter = getAdapter(session.provider ?? DEFAULT_CHANNEL_PROVIDER);
  if (!adapter.signalTyping) return;

  const lastReceivedChatId = await lastReceivedAddress(supabase, {
    provider: session.provider,
    isGroup: conversation.is_group,
    organizationId: input.organizationId,
    conversationId: input.conversationId,
    contactId: conversation.contact_id ?? null,
  });
  const recipient = adapter.resolveRecipient({
    isGroup: conversation.is_group,
    groupChatId: conversation.group_chat_id,
    phoneNumber: conversation.contacts?.phone_number,
    waIdentity: conversation.contacts?.wa_identity,
    waLid: conversation.contacts?.wa_lid,
    ultimoRecebidoChatId: lastReceivedChatId,
  });
  if (!recipient) return;

  await adapter.signalTyping({
    organizationId: input.organizationId,
    sessionRef: resolveSessionRef(session),
    recipient,
    inboundExternalId: await lastMessageOfCustomer(supabase, input),
  });
}

async function lastMessageOfCustomer(
  supabase: SupabaseClient,
  input: TypingIndicatorInput,
): Promise<string | null> {
  const { data } = await supabase
    .from("messages")
    .select("external_id")
    .eq("organization_id", input.organizationId)
    .eq("conversation_id", input.conversationId)
    .eq("direction", "inbound")
    .not("type", "in", "(reaction,system)")
    .order("sent_at", { ascending: false, nullsFirst: false })
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  return (data as { external_id: string | null } | null)?.external_id ?? null;
}
