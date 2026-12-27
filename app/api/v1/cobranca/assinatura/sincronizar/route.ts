/**
 * POST /api/v1/cobranca/assinatura/sincronizar — "I already paid" and the checkout
 * return (`?voltou=1`), spec §7b.4 and §7d.5.
 */
import { randomUUID } from "node:crypto";

import { checkRateLimit } from "@/lib/ai/dispatcher/rate-limit";
import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { synchronize } from "@/lib/billing/sync";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { isModuleEnabled } from "@/lib/installation/modules";
import { isOperating } from "@/lib/organization/operante";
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

  const rate = await checkRateLimit(`cobranca-sincronizar:${orgId}`, 1, 30);
  if (!rate.allowed) {
    return fail("rate_limited", "Wait a few seconds to check again.", 429, { requestId, headers: { "Retry-After": "30" } });
  }
  const r = await synchronize(admin, orgId);
  if (r.tipo === "isenta") return fail("not_found", "Your company has no billing plan.", 404, { requestId });
  if (r.tipo === "falhou" && !r.transitorio) {
    // An invalid key or invalid read belongs to the system owner: waiting does not solve it.
    return fail("provedor_recusou", "The payment provider refused the check. Talk to whoever administers the system.", 502, { requestId });
  }
  if (r.tipo === "falhou") {
    return fail("provedor_indisponivel", "We can't reach the payment provider right now. Try again in a few minutes.", 503, { requestId });
  }
  const [subscriptionRow, org] = await Promise.all([
    admin.from("billing_subscriptions").select("status, live_subscription_count").eq("organization_id", orgId).maybeSingle(),
    admin.from("organizations").select("status").eq("id", orgId).maybeSingle(),
  ]);
  if (subscriptionRow.error || org.error) return fail("internal_error", "Couldn't read the status.", 500, { requestId });
  const subscription = subscriptionRow.data as { status: string; live_subscription_count: number } | null;
  const estadoMap: Record<string, string> = { active: "ativa", cancelled: "cancelada", past_due: "em_atraso" };
  return ok(
    {
      estado: subscription ? (estadoMap[subscription.status] ?? subscription.status) : null,
      assinaturas_vivas: subscription?.live_subscription_count ?? 0,
      org_operante: isOperating((org.data as { status?: string } | null)?.status),
    },
    { requestId },
  );
}
