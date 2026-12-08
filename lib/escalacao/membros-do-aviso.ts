
import type { SupabaseClient } from "@supabase/supabase-js";

import { logger } from "@/lib/logger";

import { noticeChainIds, noticeDestinationMode, resolveNoticeDestination } from "./destino-do-aviso";
import { normalizeNoticePhone, validNoticePhone } from "./estado-do-aviso";


export type NoticeContextConversation = {
  assigned_to_user_id: string | null;
  assignee_kind: string | null;
};

export type NoticeContextDeal = { owner_user_id: string | null; owner_kind: string | null };

export type NoticeContextContact = { carteira_user_id: string | null };


export interface NoticeContextData {
  conversa: NoticeContextConversation | null;
  negocio: NoticeContextDeal | null;
  contato: NoticeContextContact | null;

  whatsapps: Map<string, string | null>;
}


export function normalizeMemberWhatsApp(raw: string): string {
  return normalizeNoticePhone(raw);
}


export function validMemberWhatsApp(rawLocal: string | null | undefined): boolean {
  return validNoticePhone(rawLocal);
}


export async function loadMemberWhatsAppNumbers(
  admin: SupabaseClient,
  organizationId: string,
  userIds: readonly string[],
): Promise<Map<string, string | null>> {
  const map = new Map<string, string | null>();
  const ids = [...new Set(userIds)];
  if (ids.length === 0) return map;
  // ⚠️ `organization_id` filtrado À MÃO: service role bypassa a RLS.
  const { data, error } = await admin
    .from("user_organizations")
    .select("user_id, whatsapp_e164")
    .eq("organization_id", organizationId)
    .is("revoked_at", null)
    .in("user_id", ids);
  if (error) throw new Error(error.message);
  for (const row of (data ?? []) as Array<{ user_id: string; whatsapp_e164: string | null }>) {
    map.set(row.user_id, validMemberWhatsApp(row.whatsapp_e164) ? row.whatsapp_e164 : null);
  }
  return map;
}


export async function loadNoticeContext(
  admin: SupabaseClient,
  input: { organizationId: string; conversationId: string | null; contactId: string | null },
): Promise<NoticeContextData> {
  const { organizationId, conversationId, contactId } = input;

  const [conversation, contact, deal] = await Promise.all([
    conversationId
      ? admin
          .from("conversations")
          .select("assigned_to_user_id, assignee_kind")
          .eq("organization_id", organizationId)
          .eq("id", conversationId)
          .maybeSingle()
      : Promise.resolve({ data: null, error: null }),
    contactId
      ? admin
          .from("contacts")
          .select("carteira_user_id")
          .eq("organization_id", organizationId)
          .eq("id", contactId)
          .maybeSingle()
      : Promise.resolve({ data: null, error: null }),
    contactId
      ? admin
          .from("crm_leads")
          .select("owner_user_id, owner_kind")
          .eq("organization_id", organizationId)
          .eq("contact_id", contactId)
          .eq("status", "open")
          .order("updated_at", { ascending: false })
          .limit(1)
          .maybeSingle()
      : Promise.resolve({ data: null, error: null }),
  ]);



  if (conversation.error || contact.error || deal.error) {
    const rowConversation = conversation.error ? null : (conversation.data as NoticeContextConversation | null);
    const rowContact = contact.error ? null : (contact.data as NoticeContextContact | null);
    const rowDeal = deal.error ? null : (deal.data as NoticeContextDeal | null);
    return {
      conversa: rowConversation,
      negocio: rowDeal,
      contato: rowContact,
      whatsapps: new Map(),
    };
  }

  const world: NoticeContextData = {
    conversa: (conversation.data as NoticeContextConversation | null) ?? null,
    negocio: (deal.data as NoticeContextDeal | null) ?? null,
    contato: (contact.data as NoticeContextContact | null) ?? null,
    whatsapps: new Map(),
  };
  const ids = noticeChainIds(world);
  world.whatsapps = await loadMemberWhatsAppNumbers(admin, organizationId, ids);
  return world;
}


export function noticeDestinationWithContext(
  config: Record<string, unknown> | null | undefined,
  worldLocal: NoticeContextData,
) {
  return resolveNoticeDestination({
    config,
    conversa: worldLocal.conversa,
    negocio: worldLocal.negocio,
    contato: worldLocal.contato,
    whatsapps: worldLocal.whatsapps,
  });
}


export async function resolveSendDestination(inputLocal: {
  config: Record<string, unknown> | null | undefined;
  organizationId: string;
  conversationId: string | null;
  contactId: string | null;
  carregaMundo?: (request: {
    organizationId: string;
    conversationId: string | null;
    contactId: string | null;
  }) => Promise<NoticeContextData>;

  aviso: "caso" | "proposta";
}): Promise<ReturnType<typeof resolveNoticeDestination>> {
  const { config, organizationId, conversationId, contactId, carregaMundo: loadsWorld, aviso: notice } = inputLocal;
  if (noticeDestinationMode(config) === "responsavel" && loadsWorld) {
    try {
      const worldLocal2 = await loadsWorld({ organizationId, conversationId, contactId });
      return noticeDestinationWithContext(config, worldLocal2);
    } catch (err) {
      logger.warn(`[aviso-de-${notice}] destino do responsável não pôde ser lido; usando o número da empresa`, {
        organizationId,
        causa: err instanceof Error ? err.message : String(err),
      });
    }
  }
  return noticeDestinationWithContext(config, {
    conversa: null,
    negocio: null,
    contato: null,
    whatsapps: new Map(),
  });
}
