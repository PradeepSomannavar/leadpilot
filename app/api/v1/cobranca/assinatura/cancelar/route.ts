/**
 * POST /api/v1/cobranca/assinatura/cancelar — the company cancels (spec §7f,
 * D-14):
 */
import { randomUUID } from "node:crypto";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { providerLimitPerOrg, providerRejection } from "@/lib/billing/failures";
import { adapter } from "@/lib/billing/providers";
import { synchronize } from "@/lib/billing/sync";
import type { BillingProvider } from "@/lib/billing/vocabulary";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { isModuleEnabled } from "@/lib/installation/modules";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

export async function POST() {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;
  const requestId = randomUUID();
  const authz = await requireRole("admin", { requestId, resource: "cobranca_assinaturas", permiteOrgSuspensa: true });
  if (!authz.ok) return authz.response;
  const admin = createAdminClient();
  if (!(await isModuleEnabled(admin, "cobranca"))) return fail("not_found", "Not found", 404, { requestId });
  const orgId = authz.org.orgId;

  const readRow = () =>
    admin
      .from("billing_subscriptions")
      .select("provider, provider_subscription_id, next_due_at, cancel_at_period_end")
      .eq("organization_id", orgId)
      .maybeSingle();
  const { data, error } = await readRow();
  if (error) return fail("internal_error", "We couldn't read the subscription.", 500, { requestId });
  const row = data as { provider: BillingProvider | null; provider_subscription_id: string | null; next_due_at: string | null; cancel_at_period_end: boolean } | null;
  if (!row) return fail("not_found", "Your company has no billing plan.", 404, { requestId });
  if (!row.provider || !row.provider_subscription_id) {
    return fail("state_conflict", "There's no paid subscription to cancel.", 409, { requestId });
  }
  if (row.cancel_at_period_end) return ok({ changed: false, acesso_ate: row.next_due_at }, { requestId });
  if (!(await providerLimitPerOrg(orgId))) {
    return fail("rate_limited", "Too many attempts in a row. Wait a minute and try again.", 429, { requestId, headers: { "Retry-After": "60" } });
  }

  try {
    await adapter(row.provider).cancelarNoFim(row.provider_subscription_id);
  } catch (e) {
    const r = providerRejection(e);
    return fail(r.code, r.message, r.status, { requestId });
  }
  // The provider has already canceled: the rest is ours. Write the flag directly (like the
  // `cancelar_no_provedor` branch of sincronizar) and audit WITH the actor before any re-read.
  const { error: markError } = await admin
    .from("billing_subscriptions")
    .update({ cancel_at_period_end: true, updated_at: new Date().toISOString() })
    .eq("organization_id", orgId);
  if (markError) logger.error("cobranca: cancelamento feito no provedor mas não gravado", { requestId, organizationId: orgId, codigo: markError.code ?? null });
  void audit({
    action: "cobranca.assinatura_cancelada",
    actorUserId: authz.user.id,
    organizationId: orgId,
    resourceType: "cobranca_assinatura",
    resourceId: orgId,
    requestId,
    metadata: { motivo: "pedido_da_empresa" },
  });
  // Best effort: the screen only wants the date; the webhook and the cron reconcile the rest.
  await synchronize(admin, orgId).catch((e: unknown) =>
    logger.error("cobranca: releitura depois de cancelar falhou", { requestId, organizationId: orgId, erro: e instanceof Error ? e.name : "desconhecido" }),
  );
  const after = await readRow();
  const accessUntil = (after.data as { next_due_at: string | null } | null)?.next_due_at ?? row.next_due_at;
  return ok({ changed: true, acesso_ate: accessUntil }, { requestId });
}
