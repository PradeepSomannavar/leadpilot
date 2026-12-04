
import type { SupabaseClient } from "@supabase/supabase-js";

import { canalAceitaTextoLivreAgora } from "@/lib/channels/janela";


export async function recusaDeMidiaForaDaJanela(
  admin: SupabaseClient,
  input: { organizationId: string; conversationId: string; agora: Date },
): Promise<string | null> {
  const { data: conversation, error: errorOfConversation } = await admin
    .from("conversations")
    .select("last_inbound_at, channel_session_id")
    .eq("id", input.conversationId)
    .eq("organization_id", input.organizationId)
    .maybeSingle();


  if (errorOfConversation) return null;

  const sessionId = (conversation?.channel_session_id as string | null | undefined) ?? null;
  let provider: string | null = null;
  if (sessionId) {
    const { data: session, error: errorOfSession } = await admin
      .from("channel_sessions")
      .select("provider")
      .eq("id", sessionId)
      .eq("organization_id", input.organizationId)
      .maybeSingle();
    if (errorOfSession) return null;
    provider = (session?.provider as string | null | undefined) ?? null;
  }

  const lastInbound = (conversation?.last_inbound_at as string | null | undefined) ?? null;

  if (canalAceitaTextoLivreAgora(provider, lastInbound, input.agora)) return null;
  return "This channel's 24-hour window is closed: outside it only an approved template can go out, and media with a caption is a free-form message. The media wasn't sent, and the text didn't go out on its own.";
}
