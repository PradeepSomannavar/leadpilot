import type { SupabaseClient } from "@supabase/supabase-js";

import { fail } from "@/lib/api/wrappers";
import { env } from "@/lib/env";
import { voiceState, doesInstallationOfferVoice, type VoiceSelection } from "@/lib/voice/opt-in";

export async function readOrganizationSelection(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: SupabaseClient<any>,
  organizationId: string,
): Promise<{ escolha: VoiceSelection; riscoAceitoEm: string | null }> {
  const { data, error } = await supabase
    .from("org_voice_calls")
    .select("enabled, risco_aceito_em")
    .eq("organization_id", organizationId)
    .maybeSingle();

  if (error) throw new Error(`org_voice_calls read: ${error.message}`);

  const row = data as { enabled: boolean; risco_aceito_em: string | null } | null;
  return { escolha: row?.enabled ?? null, riscoAceitoEm: row?.risco_aceito_em ?? null };
}

export async function requireVoiceEnabled(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: SupabaseClient<any>,
  organizationId: string,
  opts: { requestId?: string; instalacaoOferece?: boolean } = {},
): Promise<Response | null> {
  let choice: VoiceSelection;
  try {
    ({ escolha: choice } = await readOrganizationSelection(supabase, organizationId));
  } catch {
    return fail(
      "voice_estado_indeterminado",
      "Couldn't confirm whether voice calling is turned on in this organization.",
      503,
      { requestId: opts.requestId },
    );
  }

  const state = voiceState(
    choice,
    opts.instalacaoOferece ?? doesInstallationOfferVoice(env.WACALLS_API_BASE_URL),
  );
  if (state.ligada) return null;

  if (state.motivo === "instalacao_nao_oferece") {
    return fail(
      "voice_indisponivel_na_instalacao",
      "Voice calling isn't available on this server.",
      503,
      { requestId: opts.requestId },
    );
  }

  return fail(
    "voice_desligada_na_organizacao",
    "Voice calling is turned off in this organization. An administrator can turn it on in Settings › Security.",
    422,
    { requestId: opts.requestId },
  );
}
