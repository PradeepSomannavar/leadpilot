import type { SupabaseClient } from "@supabase/supabase-js";

import { logger } from "@/lib/logger";

export const OFFICIAL_CONNECTION_SOURCES = ["embedded_signup", "token_manual"] as const;

export type OfficialConnectionSource = (typeof OFFICIAL_CONNECTION_SOURCES)[number];

export const EMBEDDED_SIGNUP_SOURCE: OfficialConnectionSource = "embedded_signup";
export const MANUAL_TOKEN_SOURCE: OfficialConnectionSource = "token_manual";

export const SOURCE_LABELS: Record<OfficialConnectionSource, string> = {
  embedded_signup: "Meta Embedded Signup",
  token_manual: "token pasted by hand",
};

export type SourceRead =
  | {
      ok: true;
      origem: OfficialConnectionSource;
      rotulo: string;
      inferida: boolean;
    }
  | { ok: false; motivo: "origem_desconhecida" | "coluna_ausente" | "falha_de_leitura" };

function isSource(value: unknown): value is OfficialConnectionSource {
  return (
    typeof value === "string" &&
    (OFFICIAL_CONNECTION_SOURCES as readonly string[]).includes(value)
  );
}

export function recordedOrigin(valueLocal: unknown): SourceRead {
  if (valueLocal === null || valueLocal === undefined) {
    return {
      ok: true,
      origem: MANUAL_TOKEN_SOURCE,
      rotulo: SOURCE_LABELS[MANUAL_TOKEN_SOURCE],
      inferida: true,
    };
  }
  if (!isSource(valueLocal)) return { ok: false, motivo: "origem_desconhecida" };
  return { ok: true, origem: valueLocal, rotulo: SOURCE_LABELS[valueLocal], inferida: false };
}

export function sourcePatch(
  source: unknown,
): { ok: true; patch: { meta_connection_origin: OfficialConnectionSource } } | { ok: false; motivo: "origem_invalida" } {
  if (!isSource(source)) return { ok: false, motivo: "origem_invalida" };
  return { ok: true, patch: { meta_connection_origin: source } };
}

export async function recordConnectionSource(
  admin: SupabaseClient,
  input: { organizationId: string; channelSessionId: string; origem: unknown },
): Promise<{ gravada: boolean; motivo?: "origem_invalida" | "coluna_ausente" | "falha" }> {
  const { organizationId, channelSessionId } = input;
  if (!organizationId || !channelSessionId) return { gravada: false, motivo: "falha" };

  const patch = sourcePatch(input.origem);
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

export async function readConnectionSource(
  admin: SupabaseClient,
  input: { organizationId: string; channelSessionId: string },
): Promise<SourceRead> {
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
    return recordedOrigin((data as { meta_connection_origin?: unknown } | null)?.meta_connection_origin);
  } catch {
    return { ok: false, motivo: "falha_de_leitura" };
  }
}
