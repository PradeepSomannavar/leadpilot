/** DE ONDE VEIO a conexão do canal oficial — Embedded Signup ou token colado à mão. */
import type { SupabaseClient } from "@supabase/supabase-js";

import { logger } from "@/lib/logger";

/** O vocabulário gravado em `channel_sessions.meta_connection_origin` (9328). */
export const ORIGENS_DA_CONEXAO_OFICIAL = ["embedded_signup", "token_manual"] as const;

export type OrigemDaConexaoOficial = (typeof ORIGENS_DA_CONEXAO_OFICIAL)[number];

/**
 * As duas portas, nomeadas para quem grava. A rota manual usa a constante dela —
 * origem vinda do corpo do request NÃO é aceita em lugar nenhum:
 */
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
      /** `true` só para linha anterior à coluna — nunca para valor lido. */
      inferida: boolean;
    }
  | { ok: false; motivo: "origem_desconhecida" | "coluna_ausente" | "falha_de_leitura" };

function ehOrigem(valor: unknown): valor is OrigemDaConexaoOficial {
  return (
    typeof valor === "string" &&
    (ORIGENS_DA_CONEXAO_OFICIAL as readonly string[]).includes(valor)
  );
}

/** O que a coluna gravada significa. */
export function origemGravada(valor: unknown): LeituraDaOrigem {
  if (valor === null || valor === undefined) {
    return {
      ok: true,
      origem: ORIGEM_DO_TOKEN_MANUAL,
      rotulo: ROTULOS_DA_ORIGEM[ORIGEM_DO_TOKEN_MANUAL],
      inferida: true,
    };
  }
  if (!ehOrigem(valor)) return { ok: false, motivo: "origem_desconhecida" };
  return { ok: true, origem: valor, rotulo: ROTULOS_DA_ORIGEM[valor], inferida: false };
}

/** O patch de UPDATE da coluna — e a recusa de qualquer coisa fora do vocabulário. */
export function patchDaOrigem(
  origem: unknown,
): { ok: true; patch: { meta_connection_origin: OrigemDaConexaoOficial } } | { ok: false; motivo: "origem_invalida" } {
  if (!ehOrigem(origem)) return { ok: false, motivo: "origem_invalida" };
  return { ok: true, patch: { meta_connection_origin: origem } };
}

/** Grava a origem na sessão que ACABOU de ser conectada. */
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
    // Coluna ausente neste banco (migration 9328 não aplicada). No UPDATE o
    // PostgREST recusa pelo cache de schema, com PGRST204, antes de o Postgres …
    const codigo = (error as { code?: string }).code;
    if (codigo === "42703" || codigo === "PGRST204") {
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

/** Lê a origem da sessão para a tela. */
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
    // Leitura desta coluna nunca quebra a tela do canal.
    return { ok: false, motivo: "falha_de_leitura" };
  }
}
