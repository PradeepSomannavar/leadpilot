import type { SupabaseClient } from "@supabase/supabase-js";

import { ensureConversation, chooseSessionForSend } from "@/lib/automation/start-conversation";
import { findContactByPhone } from "@/lib/channels/contact-by-phone";
import { channelDisabled } from "@/lib/channels/desativado";
import { readChannelState } from "@/lib/channels/state";
import { phoneLookupVariants, canonicalPhoneBR } from "@/lib/channels/phone-variants";
import { parseDialablePhone } from "@/lib/messaging/contact-card";

type Admin = SupabaseClient;

export interface OpenSharedContactInput {
  channel_session_id?: string;
  contact_id?: string;
  phone_number?: string;
  name?: string;
}

export interface OpenSharedContactResult {
  conversation_id: string;
  contact_id: string;
}

async function findContactByPhoneVariants(
  admin: Admin,
  orgId: string,
  rawPhone: string,
): Promise<{ id: string; phone_number: string } | null> {
  return findContactByPhone(admin as never, orgId, rawPhone);
}

async function resolveContactId(
  admin: Admin,
  orgId: string,
  input: OpenSharedContactInput,
): Promise<string> {
  if (input.contact_id) {
    const { data, error } = await admin
      .from("contacts")
      .select("id")
      .eq("organization_id", orgId)
      .eq("id", input.contact_id)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!data) throw new Error("contact_not_found");
    return (data as { id: string }).id;
  }

  const phone = input.phone_number ? parseDialablePhone(input.phone_number) : null;
  if (!phone) throw new Error("invalid_phone");
  const canonical = canonicalPhoneBR(phone);

  const existing = await findContactByPhoneVariants(admin, orgId, canonical);
  if (existing) return existing.id;

  const waid = canonical.replace(/\D/g, "");
  const { data: contactId, error: upsertErr } = await admin.rpc(
    "fn_upsert_wa_contact" as never,
    {
      p_org: orgId,
      p_kind: "phone",
      p_phone: canonical,
      p_lid: null,
      p_chat_id: waid,
      p_notify: input.name?.trim() || null,
    } as never,
  );
  if (upsertErr || !contactId) {
    throw new Error(upsertErr?.message ?? "contact_upsert_failed");
  }
  return contactId as string;
}

export async function openSharedContactConversation(
  admin: Admin,
  organizationId: string,
  input: OpenSharedContactInput,
): Promise<OpenSharedContactResult> {
  const chosenByCaller = Boolean(input.channel_session_id);
  const withoutChannelChosen = chosenByCaller
    ? null
    : await chooseSessionForSend(admin, organizationId, {
        preferirTelefone: Boolean(input.phone_number),
      });
  const sessionId = input.channel_session_id ?? withoutChannelChosen?.id ?? null;
  if (!sessionId) {
    throw new Error(
      withoutChannelChosen?.todosDesligados ? "session_unavailable" : "session_not_found",
    );
  }
  const { data: session, error: sessErr } = await admin
    .from("channel_sessions")
    .select("id, provider, status, metadata")
    .eq("organization_id", organizationId)
    .eq("id", sessionId)
    .maybeSingle();
  if (sessErr) throw new Error(sessErr.message);
  if (!session) throw new Error("session_not_found");

  const sessionLocal = session as {
    id: string;
    provider: string | null;
    status: string | null;
    metadata: unknown;
  };
  if (channelDisabled(sessionLocal.metadata)) throw new Error("session_unavailable");
  if (chosenByCaller && !readChannelState(sessionLocal.status).utilizavel) {
    throw new Error("session_unavailable");
  }

  const contactId = await resolveContactId(admin, organizationId, input);
  // 12):
  const { data: target, error: targetErr } = await admin
    .from("contacts")
    .select("is_personal")
    .eq("organization_id", organizationId)
    .eq("id", contactId)
    .maybeSingle();
  if (targetErr) throw new Error(targetErr.message);
  if ((target as { is_personal?: boolean } | null)?.is_personal === true) {
    throw new Error("contact_personal");
  }
  const conversationId = await ensureConversation(
    admin,
    organizationId,
    contactId,
    sessionId,
  );
  return { conversation_id: conversationId, contact_id: contactId };
}
