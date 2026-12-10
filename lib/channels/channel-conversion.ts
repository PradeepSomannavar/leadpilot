import type { SupabaseClient } from "@supabase/supabase-js";

import { ARCHIVED_AT, queryTolerantToMissingArchived } from "./archived";
import { getAdapter } from "./index";
import { CHANNEL_SESSION_REF_COLUMNS, resolveSessionRef, type ChannelSessionRef } from "./session-ref";
import type { ChannelConversionInput, ChannelConversionResult } from "./types";

export type SaleForChannel = Omit<
  ChannelConversionInput,
  "organizationId" | "sessionRef" | "providerConversationId"
>;

export interface ReportingChannel {
  reportar(sale: SaleForChannel): Promise<ChannelConversionResult>;
}

const CONVERSATIONS_CONSIDERED = 5;

export async function channelReportingConversion(
  admin: SupabaseClient,
  organizationId: string,
  contactId: string | null,
): Promise<ReportingChannel | null> {
  if (!contactId) return null;

  const { data: conversations, error } = await admin
    .from("conversations")
    .select("channel_session_id, provider_conversation_id")
    .eq("organization_id", organizationId)
    .eq("contact_id", contactId)
    .order("last_message_at", { ascending: false, nullsFirst: false })
    .limit(CONVERSATIONS_CONSIDERED);
  if (error) throw new Error(`conversas_ilegiveis: ${error.message}`);

  for (const c of (conversations ?? []) as {
    channel_session_id: string | null;
    provider_conversation_id: string | null;
  }[]) {
    if (!c.channel_session_id) continue;

    const base = () =>
      admin
        .from("channel_sessions")
        .select(CHANNEL_SESSION_REF_COLUMNS)
        .eq("organization_id", organizationId)
        .eq("id", c.channel_session_id as string);
    const { data: session, error: errorOfSession } = await queryTolerantToMissingArchived(
      () => base().is(ARCHIVED_AT, null).maybeSingle(),
      () => base().maybeSingle(),
    );
    if (errorOfSession) throw new Error(`sessao_ilegivel: ${errorOfSession.message}`);
    if (!session) continue;

    const ref = session as unknown as ChannelSessionRef;
    let adapter;
    try {
      adapter = getAdapter(ref.provider);
    } catch {
      continue;
    }
    const reportConversion = adapter.reportConversion;
    const sessionRef = resolveSessionRef(ref);
    if (!reportConversion || !sessionRef) continue;

    return {
      reportar: (saleLocal) =>
        reportConversion({
          ...saleLocal,
          organizationId,
          sessionRef,
          providerConversationId: c.provider_conversation_id,
        }),
    };
  }
  return null;
}
