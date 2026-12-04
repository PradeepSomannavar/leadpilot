import type { SupabaseClient } from "@supabase/supabase-js";

import { fecharAvisoDePausaDoCanalArquivado } from "@/lib/channels/central-de-pausa";
import type { WacallsClient } from "@/lib/wacalls/client";

export interface ResultadoDoDesparear {
  desapareado: boolean;
  channelSessionId: string | null;
}

async function tolerateSessionNonexistent(action: () => Promise<void>): Promise<void> {
  try {
    await action();
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (!msg.startsWith("wacalls_404")) throw err;
  }
}

export async function desligarSessaoDeVozNoTransporte(
  wacalls: WacallsClient,
  sessionId: string,
): Promise<void> {
  await tolerateSessionNonexistent(() => wacalls.logoutSession(sessionId));
  await tolerateSessionNonexistent(() => wacalls.deleteSession(sessionId));
}

export async function despareaVoz(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: SupabaseClient<any>,
  wacalls: WacallsClient,
  organizationId: string,
): Promise<ResultadoDoDesparear> {
  const { data } = await supabase
    .from("channel_sessions")
    .select("id, wacalls_session_id")
    .eq("organization_id", organizationId)
    .eq("provider", "wacalls")
    .is("archived_at", null)
    .maybeSingle();

  const row = data as { id: string; wacalls_session_id: string | null } | null;

  if (!row) return { desapareado: false, channelSessionId: null };

  const sessionInWacalls = row.wacalls_session_id;
  if (sessionInWacalls) {
    await desligarSessaoDeVozNoTransporte(wacalls, sessionInWacalls);
  }

  const now = new Date().toISOString();
  const { error } = await supabase
    .from("channel_sessions")
    .update({
      archived_at: now,
      status: "STOPPED",
      last_status_change_at: now,
      wacalls_session_id: null,
      wacalls_paired_at: null,
    })
    .eq("organization_id", organizationId)
    .eq("id", row.id);

  if (error) throw new Error(`channel_sessions archive: ${error.message}`);

  await fecharAvisoDePausaDoCanalArquivado(supabase, { id: row.id, organization_id: organizationId });

  return { desapareado: true, channelSessionId: row.id };
}
