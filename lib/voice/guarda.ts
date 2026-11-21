/** A PORTA QUE TODA ROTA DE VOZ ATRAVESSA ANTES DE FAZER QUALQUER COISA. */
import type { SupabaseClient } from "@supabase/supabase-js";

import { fail } from "@/lib/api/wrappers";
import { env } from "@/lib/env";
import { estadoDaVoz, instalacaoOfereceVoz, type EscolhaDeVoz } from "@/lib/voice/opt-in";

/**
 * Lê `org_voice_calls.enabled`. `null` = a organização nunca escolheu, e isso é
 * "desligado" (ver o cabeçalho da migration 0234).
 */
export async function lerEscolhaDaOrg(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: SupabaseClient<any>,
  organizationId: string,
): Promise<{ escolha: EscolhaDeVoz; riscoAceitoEm: string | null }> {
  const { data, error } = await supabase
    .from("org_voice_calls")
    .select("enabled, risco_aceito_em")
    .eq("organization_id", organizationId)
    .maybeSingle();

  if (error) throw new Error(`org_voice_calls read: ${error.message}`);

  const linha = data as { enabled: boolean; risco_aceito_em: string | null } | null;
  return { escolha: linha?.enabled ?? null, riscoAceitoEm: linha?.risco_aceito_em ?? null };
}

/** `null` = pode seguir. Uma `Response` = a rota devolve isso e para. */
export async function exigirVozLigada(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: SupabaseClient<any>,
  organizationId: string,
  /** `instalacaoOferece` existe para não haver DUAS fontes do mesmo fato. */
  opts: { requestId?: string; instalacaoOferece?: boolean } = {},
): Promise<Response | null> {
  let escolha: EscolhaDeVoz;
  try {
    ({ escolha } = await lerEscolhaDaOrg(supabase, organizationId));
  } catch {
    // FECHADO NA AÇÃO, mas com o código HONESTO. Devolver
    // `voice_desligada_na_organizacao` aqui faria a tela dizer "peça a um …
    return fail(
      "voice_estado_indeterminado",
      "Couldn't confirm whether voice calling is turned on in this organization.",
      503,
      { requestId: opts.requestId },
    );
  }

  const estado = estadoDaVoz(
    escolha,
    opts.instalacaoOferece ?? instalacaoOfereceVoz(env.WACALLS_API_BASE_URL),
  );
  if (estado.ligada) return null;

  if (estado.motivo === "instalacao_nao_oferece") {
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
