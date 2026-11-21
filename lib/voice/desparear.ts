/** DESPAREAR DE VERDADE — o ato que faltava para "desligar" não ser um rótulo. */
import type { SupabaseClient } from "@supabase/supabase-js";

import { fecharAvisoDePausaDoCanalArquivado } from "@/lib/channels/central-de-pausa";
import type { WacallsClient } from "@/lib/wacalls/client";

export interface ResultadoDoDesparear {
  /** `false` quando não havia nada pareado — desparear o nada é sucesso, não erro. */
  desapareado: boolean;
  channelSessionId: string | null;
}

async function tolerarSessaoInexistente(acao: () => Promise<void>): Promise<void> {
  try {
    await acao();
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (!msg.startsWith("wacalls_404")) throw err;
  }
}

/**
 * Só o lado do transporte: logout e delete da sessão no WaCalls, tolerando a
 * sessão que ele já não conhece.
 */
export async function desligarSessaoDeVozNoTransporte(
  wacalls: WacallsClient,
  sessionId: string,
): Promise<void> {
  await tolerarSessaoInexistente(() => wacalls.logoutSession(sessionId));
  await tolerarSessaoInexistente(() => wacalls.deleteSession(sessionId));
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

  const linha = data as { id: string; wacalls_session_id: string | null } | null;

  // Idempotente por construção: desligar duas vezes, ou desligar sem nunca ter
  // pareado, não pode virar erro na cara de quem está justamente tentando …
  if (!linha) return { desapareado: false, channelSessionId: null };

  const sessaoNoWacalls = linha.wacalls_session_id;
  if (sessaoNoWacalls) {
    // Erro daqui sobe e o chamador NÃO arquiva. Engolir seria dizer
    // "desconectado" com o aparelho vinculado.
    await desligarSessaoDeVozNoTransporte(wacalls, sessaoNoWacalls);
  }

  const agora = new Date().toISOString();
  const { error } = await supabase
    .from("channel_sessions")
    .update({
      archived_at: agora,
      status: "STOPPED",
      last_status_change_at: agora,
      // A identidade do lado do WaCalls deixou de existir; guardá-la faria um
      // pareamento futuro tentar reusar um id que o processo não conhece mais.
      wacalls_session_id: null,
      wacalls_paired_at: null,
    })
    .eq("organization_id", organizationId)
    .eq("id", linha.id);

  if (error) throw new Error(`channel_sessions archive: ${error.message}`);

  // Canal pausado e depois desligado: o aviso de pausa resolve junto (issue #2389).
  await fecharAvisoDePausaDoCanalArquivado(supabase, { id: linha.id, organization_id: organizationId });

  return { desapareado: true, channelSessionId: linha.id };
}
