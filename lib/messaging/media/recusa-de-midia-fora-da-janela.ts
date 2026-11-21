/**
 * A RECUSA DA MÍDIA FORA DA JANELA DE 24 HORAS, no caminho que envia por
 * `sendMessageHandler` (automação e o atalho inline do follow-up).
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { canalAceitaTextoLivreAgora } from "@/lib/channels/janela";

/** Motivo da recusa, ou `null` quando a mídia pode sair agora. */
export async function recusaDeMidiaForaDaJanela(
  admin: SupabaseClient,
  input: { organizationId: string; conversationId: string; agora: Date },
): Promise<string | null> {
  const { data: conversa, error: erroDaConversa } = await admin
    .from("conversations")
    .select("last_inbound_at, channel_session_id")
    .eq("id", input.conversationId)
    .eq("organization_id", input.organizationId)
    .maybeSingle();
  // Erro de leitura: falha ABERTA. Não saber o canal não é prova de que ele
  // restringe; a mídia segue pela mesma direção de `canalAceitaTextoLivreAgora`.
  if (erroDaConversa) return null;

  const sessionId = (conversa?.channel_session_id as string | null | undefined) ?? null;
  let provider: string | null = null;
  if (sessionId) {
    const { data: sessao, error: erroDaSessao } = await admin
      .from("channel_sessions")
      .select("provider")
      .eq("id", sessionId)
      .eq("organization_id", input.organizationId)
      .maybeSingle();
    if (erroDaSessao) return null;
    provider = (sessao?.provider as string | null | undefined) ?? null;
  }

  const ultimoInbound = (conversa?.last_inbound_at as string | null | undefined) ?? null;

  if (canalAceitaTextoLivreAgora(provider, ultimoInbound, input.agora)) return null;
  return "This channel's 24-hour window is closed: outside it only an approved template can go out, and media with a caption is a free-form message. The media wasn't sent, and the text didn't go out on its own.";
}
