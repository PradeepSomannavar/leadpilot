/**
 * Resolve uma chamada (`voice_calls`) da organização + a sessão WaCalls dona
 * dela, num só round-trip — compartilhado pelas rotas de webrtc/accept/ …
 */
import type { SupabaseClient } from "@supabase/supabase-js";

export interface VoiceCallWithSession {
  id: string;
  wacallsCallId: string;
  wacallsSessionId: string;
  status: string;
  contactId: string | null;
  /** Quem está NA LINHA. `null` numa chamada recebida que ninguém atendeu ainda. */
  ownerUserId: string | null;
  /** Quem discou pelo CRM. `null` em toda ligação recebida. */
  createdBy: string | null;
}

/** Só quem está na linha desliga. */
export function podeEncerrar(call: VoiceCallWithSession, userId: string): boolean {
  if (call.ownerUserId) return call.ownerUserId === userId;
  return call.createdBy !== null && call.createdBy === userId;
}

export async function resolveVoiceCall(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: SupabaseClient<any>,
  organizationId: string,
  voiceCallId: string,
): Promise<VoiceCallWithSession | null> {
  const { data } = await supabase
    .from("voice_calls")
    .select(
      "id, wacalls_call_id, status, contact_id, owner_user_id, created_by, channel_sessions!inner(wacalls_session_id)",
    )
    .eq("organization_id", organizationId)
    .eq("id", voiceCallId)
    .maybeSingle();
  const row = data as {
    id: string;
    wacalls_call_id: string;
    status: string;
    contact_id: string | null;
    owner_user_id: string | null;
    created_by: string | null;
    channel_sessions: { wacalls_session_id: string | null } | null;
  } | null;
  if (!row?.channel_sessions?.wacalls_session_id) return null;
  return {
    id: row.id,
    wacallsCallId: row.wacalls_call_id,
    wacallsSessionId: row.channel_sessions.wacalls_session_id,
    status: row.status,
    contactId: row.contact_id,
    ownerUserId: row.owner_user_id,
    createdBy: row.created_by,
  };
}
