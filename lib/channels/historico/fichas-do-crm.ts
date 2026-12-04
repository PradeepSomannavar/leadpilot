import type { SupabaseClient } from "@supabase/supabase-js";

import { chooseCanonicalContact } from "@/lib/channels/contato-por-telefone";
import { chatIdentity } from "@/lib/channels/historico/mapear";
import { phoneLookupVariants } from "@/lib/channels/phone-variants";
import { parseChatId, telefoneAlternativoDe, type WahaPayload } from "@/lib/waha/ingest";

export type ImportScope = "todos" | "so_crm";

export type CrmRecord = { contactId: string };

export async function crmRecordForChat(
  admin: SupabaseClient,
  args: { organizationId: string; telefones: string[]; lid: string | null },
): Promise<CrmRecord | null> {
  const { organizationId } = args;

  if (args.lid) {
    const { data, error } = await admin
      .from("contacts")
      .select("id")
      .eq("organization_id", organizationId)
      .eq("wa_lid", args.lid)
      .is("is_merged_into", null)
      .eq("is_anonymized", false)
      .limit(1);
    if (error) throw new Error(`fichas_do_crm: ${error.message}`);
    const found = ((data ?? []) as Array<{ id: string }>)[0];
    if (found) return { contactId: found.id };
  }

  const phones = new Set(args.telefones.filter((t) => t && t.trim() !== ""));
  for (const phoneLocal of phones) {
    const variants = phoneLookupVariants(phoneLocal);
    if (variants.length === 0) continue;
    const { data, error } = await admin
      .from("contacts")
      .select("id, phone_number")
      .eq("organization_id", organizationId)
      .in("phone_number", variants)
      .is("is_merged_into", null)
      .eq("is_anonymized", false)
      .limit(4);
    if (error) throw new Error(`fichas_do_crm: ${error.message}`);
    const chosen = chooseCanonicalContact(
      (data ?? []) as Array<{ id: string; phone_number: string | null }>,
      phoneLocal,
    );
    if (chosen) return { contactId: chosen.id };
  }
  return null;
}

export function chatPhonesForRecord(
  chatId: string,
  phoneResolved: string | null,
  messages: WahaPayload[],
): string[] {
  const phonesLocal = new Set<string>();
  const sum = (value: string | null | undefined) => {
    const digits = (value ?? "").replace(/\D/g, "");
    if (digits) phonesLocal.add(digits);
  };
  sum(parseChatId(chatId).phone);
  sum(phoneResolved);
  for (const p of messages) {
    sum(telefoneAlternativoDe(p));
    sum(chatIdentity(p).phone);
  }
  return [...phonesLocal];
}
