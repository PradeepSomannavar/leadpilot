import type { SupabaseClient } from "@supabase/supabase-js";

import { logger } from "@/lib/logger";

export const ORIGENS_DA_CONEXAO_OFICIAL = ["embedded_signup", "token_manual"] as const;

export type OrigemDaConexaoOficial = (typeof ORIGENS_DA_CONEXAO_OFICIAL)[number];

export const ORIGEM_DO_EMBEDDED_SIGNUP: OrigemDaConexaoOficial = "embedded_signup";
export const ORIGEM_DO_TOKEN_MANUAL: OrigemDaConexaoOficial = "token_manual";

export const ROTULOS_DA_ORIGEM: Record<OrigemDaConexaoOficial, string> = {
  embedded_signup: "Meta Embedded Signup",
  token_manual: "token pasted by hand",
};

export type LeituraDaOrigem =
  | {
      ok: true;
      origem: OrigemDaConexaoOficial;
      rotulo: string;
      inferida: boolean;
    }
  | { ok: false; motivo: "origem_desconhecida" | "coluna_ausente" | "falha_de_leitura" };

function isSource(value: unknown): value is OrigemDaConexaoOficial {
  return (
    typeof value === "string" &&
    (ORIGENS_DA_CONEXAO_OFICIAL as readonly string[]).includes(value)
  );
}

export function origemGravada(valueLocal: unknown): LeituraDaOrigem {
  if (valueLocal === null || valueLocal === undefined) {
    return {
      ok: true,
      origem: ORIGEM_DO_TOKEN_MANUAL,
      rotulo: ROTULOS_DA_ORIGEM[ORIGEM_DO_TOKEN_MANUAL],
      inferida: true,
    };
  }
  if (!isSource(valueLocal)) return { ok: false, motivo: "origem_desconhecida" };
  return { ok: true, origem: valueLocal, rotulo: ROTULOS_DA_ORIGEM[valueLocal], inferida: false };
}

export function patchDaOrigem(
  source: unknown,
): { ok: true; patch: { meta_connection_origin: OrigemDaConexaoOficial } } | { ok: false; motivo: "origem_invalida" } {
  if (!isSource(source)) return { ok: false, motivo: "origem_invalida" };
  return { ok: true, patch: { meta_connection_origin: source } };
}

export async function registrarOrigemDaConexao(
  admin: SupabaseClient,
  input: { organizationId: string; channelSessionId: string; origem: unknown },
): Promise<{ gravada: boolean; motivo?: "origem_invalida" | "coluna_ausente" | "falha" }> {
  const { organizationId, channelSessionId } = input;
  if (!organizationId || !channelSessionId) return { gravada: false, motivo: "falha" };

  const patch = patchDaOrigem(input.origem);
  if (!patch.ok) return { gravada: false, motivo: patch.motivo };

  try {
    const { error } = await admin
      .from("channel_sessions")
      .update(patch.patch)
      .eq("organization_id", organizationId)
      .eq("id", channelSessionId);
    if (!error) return { gravada: true };
    const codeLocal = (error as { code?: string }).code;
    if (codeLocal === "42703" || codeLocal === "PGRST204") {
      return { gravada: false, motivo: "coluna_ausente" };
    }
    logger.warn("[meta.origem] não gravou a origem da conexão", {
      codigo: (error as { code?: string }).code ?? null,
    });
    return { gravada: false, motivo: "falha" };
  } catch (err) {
    logger.warn("[meta.origem] falha ao gravar a origem da conexão", {
      error: err instanceof Error ? err.message : String(err),
    });
    return { gravada: false, motivo: "falha" };
  }
}

export async function lerOrigemDaConexao(
  admin: SupabaseClient,
  input: { organizationId: string; channelSessionId: string },
): Promise<LeituraDaOrigem> {
  const { organizationId, channelSessionId } = input;
  if (!organizationId || !channelSessionId) return { ok: false, motivo: "falha_de_leitura" };

  try {
    const { data, error } = await admin
      .from("channel_sessions")
      .select("meta_connection_origin")
      .eq("organization_id", organizationId)
      .eq("id", channelSessionId)
      .maybeSingle();
    if (error) {
      if ((error as { code?: string }).code === "42703") {
        return { ok: false, motivo: "coluna_ausente" };
      }
      return { ok: false, motivo: "falha_de_leitura" };
    }
    return origemGravada((data as { meta_connection_origin?: unknown } | null)?.meta_connection_origin);
  } catch {
    return { ok: false, motivo: "falha_de_leitura" };
  }
}
