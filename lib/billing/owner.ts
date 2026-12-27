import type { SupabaseClient } from "@supabase/supabase-js";

import { invalidateOrganization } from "@/lib/auth/short-lived-cache";
import { logger } from "@/lib/logger";
import { mapPlanValuesFromDb } from "@/lib/billing/db-columns";
import { isOperating, type SuspensionType } from "@/lib/organization/operante";

export interface TenantOrganization {
  id: string;
  status: string;
  suspended_kind: string | null;
}
export interface LoadedPlan {
  id: string;
  intervalo: string;
  trial_dias: number;
  max_assentos: number | null;
  max_canais: number | null;
  arquivado_em: string | null;
}

export async function readTenantOrganization(db: SupabaseClient, id: string): Promise<TenantOrganization | null | "erro"> {
  const { data, error } = await db.from("organizations").select("id, status, suspended_kind").eq("id", id).maybeSingle();
  if (error) return "erro";
  return (data as TenantOrganization | null) ?? null;
}

export async function readPlan(db: SupabaseClient, id: string): Promise<LoadedPlan | null | "erro"> {
  const { data, error } = await db
    .from("billing_plans")
    .select("id, intervalo:billing_interval, trial_dias:trial_days, max_assentos:max_seats, max_canais:max_channels, arquivado_em:archived_at")
    .eq("id", id)
    .maybeSingle();
  if (error) return "erro";
  return data ? (mapPlanValuesFromDb(data as unknown as Record<string, unknown>) as unknown as LoadedPlan) : null;
}

const KIND_OF_BILLING: SuspensionType = "cobranca";

export async function reactivateIfSuspendedForBilling(
  db: SupabaseClient,
  org: TenantOrganization,
  actor: string,
): Promise<{ reativada: boolean } | null> {
  if (isOperating(org.status) || org.suspended_kind !== KIND_OF_BILLING) return { reativada: false };
  const { data, error } = await db.rpc("fn_reactivate_organization", {
    p_org: org.id,
    p_kind_exigido: KIND_OF_BILLING,
    p_ator: actor,
  });
  if (error) {
    logger.error("cobrança: reativação da empresa falhou", { org: org.id, codigo: error.code });
    return null;
  }
  invalidateOrganization(org.id);
  return { reativada: (data as { changed?: unknown } | null)?.changed === true };
}
