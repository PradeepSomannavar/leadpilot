import type { SupabaseClient } from "@supabase/supabase-js";

import { samePhoneInList } from "@/lib/channels/phone-variants";
import { logger } from "@/lib/logger";
import { chatIdFromWaMessageId } from "@/lib/waha/message-id";

const SUFFIXES_INDIVIDUAL = ["@c.us", "@s.whatsapp.net", "@lid"] as const;

export function messageIndividualChat(chat: string | null): string | null {
  if (!chat) return null;
  const suffix = SUFFIXES_INDIVIDUAL.find((s) => chat.endsWith(s));
  if (!suffix) return null;
  const core = chat.slice(0, chat.length - suffix.length);
  return /^[0-9]+$/.test(core) ? chat : null;
}

export function doesChatStillBelongToRecord(
  chat: string,
  numbersOfRecord: ReadonlyArray<string | null | undefined>,
): boolean {
  if (chat.endsWith("@lid")) return true;
  return samePhoneInList(numbersOfRecord, `+${chat.slice(0, chat.indexOf("@"))}`) !== undefined;
}

export async function lastReceivedChatId(
  admin: SupabaseClient,
  args: { organizationId: string; conversationId: string; contactId: string | null },
): Promise<string | null> {
  if (!args.contactId) return null;
  try {
    const { data: extras, error: errorExtras } = await admin
      .from("contact_phones")
      .select("phone_number")
      .eq("organization_id", args.organizationId)
      .eq("contact_id", args.contactId);
    if (errorExtras) throw errorExtras;
    if (!extras || extras.length === 0) return null;

    const { data: receivedItems, error: errorMessages } = await admin
      .from("messages")
      .select("external_id")
      .eq("organization_id", args.organizationId)
      .eq("conversation_id", args.conversationId)
      .eq("direction", "inbound")
      .not("external_id", "is", null)
      .order("created_at", { ascending: false })
      .limit(1);
    if (errorMessages) throw errorMessages;

    const externalId = (receivedItems?.[0] as { external_id?: unknown } | undefined)?.external_id;
    if (typeof externalId !== "string") return null;
    const chat = messageIndividualChat(chatIdFromWaMessageId(externalId));
    if (!chat) return null;
    if (doesChatStillBelongToRecord(chat, extras.map((e) => e.phone_number))) return chat;

    const { data: record, error: errorRecord } = await admin
      .from("contacts")
      .select("phone_number")
      .eq("organization_id", args.organizationId)
      .eq("id", args.contactId)
      .maybeSingle();
    if (errorRecord) throw errorRecord;
    return doesChatStillBelongToRecord(chat, [record?.phone_number]) ? chat : null;
  } catch (errorLocal) {
    // Só a organização no log: o chat e o contato carregam telefone.
    logger.warn("waha: endereço da última mensagem recebida indisponível; segue pela regra de hoje", {
      organization_id: args.organizationId,
      detail: errorLocal instanceof Error ? errorLocal.message : "erro_desconhecido",
    });
    return null;
  }
}
