// lib/propostas/padroes-da-organizacao.ts
import type { SupabaseClient } from "@supabase/supabase-js";

const DEFAULT_DAYS_OF_VALIDITY = 15;
const DEFAULT_DAYS_OF_FOLLOWUP = 3;

export interface PadroesDaProposta {
  defaultValidDays: number;
  defaultConditions: string | null;
  followupDias: number;

  avisarNoWhatsApp: boolean;
}

function object(v: unknown): Record<string, unknown> | null {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

/** `organizations.settings` → validade e condições padrão. Pura; nunca lança. */
export function resolverPadroesDaProposta(settings: unknown): PadroesDaProposta {
  const proposals = object(object(settings)?.proposals);
  const days = proposals?.default_valid_days;
  const conditions = proposals?.default_conditions;
  const followup = proposals?.followup_dias;
  return {
    defaultValidDays: typeof days === "number" && days > 0 ? days : DEFAULT_DAYS_OF_VALIDITY,
    defaultConditions: typeof conditions === "string" ? conditions : null,
    followupDias: typeof followup === "number" && followup > 0 ? followup : DEFAULT_DAYS_OF_FOLLOWUP,
    avisarNoWhatsApp: proposals?.avisar_no_whatsapp !== false,
  };
}

/** Lê a linha da organização e aplica a regra pura. */
export async function buscarPadroesDaOrganizacao(
  db: SupabaseClient,
  organizationId: string,
): Promise<PadroesDaProposta> {
  const { data } = await db.from("organizations").select("settings").eq("id", organizationId).single();
  return resolverPadroesDaProposta((data as { settings?: unknown } | null)?.settings);
}
