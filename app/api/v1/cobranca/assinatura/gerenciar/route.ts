/**
 * POST /api/v1/cobranca/assinatura/gerenciar — the provider portal, where the
 * company changes its card and views invoices (spec §13).
 */
import { randomUUID } from "node:crypto";

import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { providerLimitPerOrg, providerRejection } from "@/lib/billing/failures";
import { adapter } from "@/lib/billing/providers";
import { companyDashboardUrl } from "@/lib/billing/url";
import type { BillingProvider } from "@/lib/billing/vocabulary";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { isModuleEnabled } from "@/lib/installation/modules";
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

  const { data, error } = await admin
    .from("billing_subscriptions")
    .select("provider, provider_customer_id")
    .eq("organization_id", authz.org.orgId)
    .maybeSingle();
  if (error) return fail("internal_error", "We couldn't read the subscription.", 500, { requestId });
  const row = data as { provider: BillingProvider | null; provider_customer_id: string | null } | null;
  const withoutPortal = () => fail("sem_portal", "Your company doesn't have a subscription with the payment provider yet.", 409, { requestId });
  if (!row?.provider || !row.provider_customer_id) return withoutPortal();
  if (!(await providerLimitPerOrg(authz.org.orgId))) {
    return fail("rate_limited", "Too many attempts in a row. Wait a minute and try again.", 429, { requestId, headers: { "Retry-After": "60" } });
  }
  try {
    const url = await adapter(row.provider).urlDeGerenciar({ clienteRef: row.provider_customer_id, urlDeVolta: companyDashboardUrl() });
    return url ? ok({ url }, { requestId }) : withoutPortal();
  } catch (e) {
    const r = providerRejection(e);
    return fail(r.code, r.message, r.status, { requestId });
  }
}
