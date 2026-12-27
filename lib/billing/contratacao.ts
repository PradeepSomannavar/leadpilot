import type { SupabaseClient } from "@supabase/supabase-js";
import { isSuspended } from "@/lib/organization/operante";
import { roleAtLeast, type AuthUser, type Role } from "@/lib/auth/types";
import { verifySubscriptionSignupIntent, INTENT_VALIDITY_MS } from "./signed-intent";
import { mapSubValuesFromDb } from "./db-columns";
export { INTENT_VALIDITY_MS } from "./signed-intent";

export const SUBSCRIPTION_SIGNUP_PATH = "/cobranca/contratar";

export function canContinueSubscriptionSignup(
  user: Pick<AuthUser, "is_platform_admin" | "platform_admin_scope" | "support">, role: Role,
): boolean {
  return !user.support && (roleAtLeast(role, "admin") || (user.is_platform_admin && user.platform_admin_scope === "full"));
}

export function firstPaymentPending(a: {
  pagamento_inicial_pendente: boolean;
  periodo_pago_desde: string | null;
  estado: string;
} | null): boolean {
  return a !== null && a.pagamento_inicial_pendente && a.periodo_pago_desde === null && a.estado !== "ativa";
}

/**
 * Prova ASSINADA emitida pela action de signup em auditoria append-only.
 * Query, user_metadata ou INSERT de audit sem HMAC não autorizam
 */
export async function readSubscriptionSignupIntent(
  db: SupabaseClient, userId: string, orgId: string, nowLocal = Date.now(),
): Promise<{ id: string; planoId: string } | null> {
  const [org, subscription] = await Promise.all([
    db.from("organizations").select("created_by, created_at, status, suspended_kind").eq("id", orgId).maybeSingle(),
    db.from("billing_subscriptions").select("plano_id:plan_id, estado:status, pagamento_inicial_pendente:initial_payment_pending, periodo_pago_desde:paid_period_started_at")
      .eq("organization_id", orgId).maybeSingle(),
  ]);
  if (org.error || subscription.error) throw new Error("contratacao: read unavailable");
  const a = subscription.data ? mapSubValuesFromDb(subscription.data) : null;
  if (!org.data || org.data.created_by !== userId || !isSuspended(org.data.status) ||
      org.data.suspended_kind !== "cobranca" || !a || !firstPaymentPending(a) || a.estado === "cancelada") return null;

  const checked = await readSignupIntent(db, userId, a.plano_id, nowLocal);
  if (!checked || checked.organization_id !== orgId) return null;
  const emitted = checked.emitida_em;
  const created = Date.parse(org.data.created_at);
  if (!Number.isFinite(created) || created < emitted - 5 * 60_000) return null;
  return { id: checked.nonce, planoId: checked.plano_id };
}

const ROWS_OF_INTENT_CHECKED = 5;

export async function readSignupIntent(
  db: SupabaseClient, userId: string, planId: string, nowLocal2 = Date.now(),
) {
  const { data, error } = await db.from("api_audit_log")
    .select("id, metadata, created_at")
    .eq("actor_user_id", userId).eq("action", "auth.signup_requested")
    .eq("metadata->contratacao->>plano_id", planId)
    .eq("metadata->contratacao->>versao", "1")
    .gte("created_at", new Date(nowLocal2 - INTENT_VALIDITY_MS).toISOString())
    .lte("created_at", new Date(nowLocal2).toISOString())
    .order("created_at", { ascending: false }).limit(ROWS_OF_INTENT_CHECKED);
  if (error) throw new Error("contratacao: intent unavailable");
  for (const row of (data ?? []) as Array<{ metadata?: { contratacao?: unknown } | null }>) {
    const valid = verifySubscriptionSignupIntent(row.metadata?.contratacao, userId, planId, nowLocal2);
    if (valid) return valid;
  }
  return null;
}
