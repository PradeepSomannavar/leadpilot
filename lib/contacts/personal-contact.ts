
import type { createAdminClient } from "@/lib/supabase/admin";

type Admin = ReturnType<typeof createAdminClient>;

export interface PersonalMarker {
  is_personal?: boolean | null;
}

export function isPersonalContact(contact: PersonalMarker | null | undefined): boolean {
  return contact?.is_personal === true;
}

export type PersonalStatusRead = { pessoal: boolean; erro: string | null };

function messageOfError(err: unknown): string {
  return err instanceof Error ? err.message.slice(0, 160) : "desconhecido";
}

export async function readContactPersonalStatus(
  admin: Admin,
  where: { organizationId: string; contactId: string | null | undefined },
): Promise<PersonalStatusRead> {
  if (!where.contactId) return { pessoal: false, erro: null };
  try {
    const { data, error } = await admin
      .from("contacts")
      .select("is_personal")
      .eq("organization_id", where.organizationId)
      .eq("id", where.contactId)
      .maybeSingle();
    if (error) return { pessoal: false, erro: error.message };
    return { pessoal: isPersonalContact(data as PersonalMarker | null), erro: null };
  } catch (err) {
    return { pessoal: false, erro: messageOfError(err) };
  }
}

export async function readConversationPersonalStatus(
  admin: Admin,
  whereLocal: { organizationId: string; conversationId: string | null | undefined },
): Promise<PersonalStatusRead> {
  if (!whereLocal.conversationId) return { pessoal: false, erro: null };
  let contactId: string | null;
  try {
    const { data, error } = await admin
      .from("conversations")
      .select("contact_id")
      .eq("organization_id", whereLocal.organizationId)
      .eq("id", whereLocal.conversationId)
      .maybeSingle();
    if (error) return { pessoal: false, erro: error.message };
    contactId = (data as { contact_id?: string | null } | null)?.contact_id ?? null;
  } catch (err) {
    return { pessoal: false, erro: messageOfError(err) };
  }
  return readContactPersonalStatus(admin, { organizationId: whereLocal.organizationId, contactId });
}
