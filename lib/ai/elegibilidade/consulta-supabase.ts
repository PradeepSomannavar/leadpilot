
import type { SupabaseClient } from "@supabase/supabase-js";

import {
  decidirElegibilidade,
  montarEstadoDeElegibilidade,
  type DecisaoDaConversa,
} from "./gate";

interface EmbeddedConversation {
  bot_silenced_until: string | null;
  assignee_kind: string | null;

  metadata: unknown;
  contacts: {
    force_human: boolean | null;

    ai_opt_out: boolean | null;
    ai_authorized_at: string | null;
    phone_number: string | null;

    tags: string[] | null;
  } | null;
  channel_sessions: { metadata: Record<string, unknown> | null } | null;
  organizations: { status: string | null; settings?: unknown } | null;
}


export async function decidirElegibilidadeDaConversaViaSupabase(
  admin: Pick<SupabaseClient, "from">,
  input: { organizationId: string; conversationId: string; agora: Date; ttlMs: number },
): Promise<DecisaoDaConversa | null> {
  const { data, error } = await admin
    .from("conversations")
    .select(
      "bot_silenced_until, assignee_kind, metadata, organizations:organization_id(status, settings), contacts:contact_id(force_human, ai_opt_out, ai_authorized_at, phone_number, tags), channel_sessions:channel_session_id(metadata)",
    )
    .eq("organization_id", input.organizationId)
    .eq("id", input.conversationId)
    .maybeSingle();

  if (error) {
    throw new Error(`eligibility: read failed — ${error.message}`);
  }
  if (data == null) return null;

  const row = data as unknown as EmbeddedConversation;
  const estado = montarEstadoDeElegibilidade({
    orgStatus: row.organizations?.status ?? null,
    canalDesativado: row.channel_sessions?.metadata?.["disabled"] ?? null,
    aiGate: row.channel_sessions?.metadata?.["ai_gate"] ?? null,
    aiGateMode: row.channel_sessions?.metadata?.["ai_gate_mode"] ?? null,
    aiTestPhoneNumbers: row.channel_sessions?.metadata?.["ai_test_phone_numbers"] ?? null,
    contactPhoneNumber: row.contacts?.phone_number ?? null,
    forceHuman: row.contacts?.force_human ?? false,
    contactTags: row.contacts?.tags ?? null,
    orgSettings: row.organizations?.settings,
    aiOptOut: row.contacts?.ai_opt_out ?? false,
    assigneeKind: row.assignee_kind,
    metadataDaConversa: row.metadata,
    botSilencedUntil: row.bot_silenced_until,
    aiAuthorizedAt: row.contacts?.ai_authorized_at ?? null,
    agora: input.agora,
    ttlMs: input.ttlMs,
  });


  return { ...decidirElegibilidade(estado), contatoDaEquipe: estado.contatoDaEquipe };
}
