import { requireSupportWrite } from "@/lib/impersonate/support";
/** Visible Operation Epic (F1) — resolves ALL open notices of the org at once. */
import { randomUUID } from "node:crypto";

import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { avisoVisivelPara, PAPEL_MINIMO_DA_CENTRAL } from "@/lib/ai/inbox-destino";
import { requireRole } from "@/lib/auth/require-role";
import { traduzir } from "@/lib/i18n/dicionario";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

export async function POST(): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();

  // Same floor as the single notice (`agent` — spec 13 §4, viewer is read-only). The
  // batch is wider, but it isn't more destructive:
  const authz = await requireRole(PAPEL_MINIMO_DA_CENTRAL, { requestId, resource: "agent_inbox_items" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => traduzir(text, authz.user.idioma);
  const { user: authUser, org } = authz;

  // Service role bypasses RLS: the filter by organization is EXPLICIT and comes from the
  // active org resolved from the cookie, never from the body.
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("agent_inbox_items")
    .update({ status: "resolved" })
    .eq("organization_id", org.orgId)
    // Only what THIS person sees: the colleague's personal notice (0689) isn't theirs to resolve.
    .or(avisoVisivelPara(authUser.id))
    .eq("status", "open")
    .select("id");
  if (error) {
    return fail("internal_error", t("Failed to resolve notifications."), 500, { requestId });
  }

  const count = data?.length ?? 0;
  if (count > 0) {
    await audit({
      action: "ai.inbox_item_status_changed",
      actorUserId: authUser.id,
      organizationId: org.orgId,
      resourceType: "agent_inbox_items",
      resourceId: null,
      requestId,
      metadata: { status: "resolved", bulk: true, count },
    });
  }

  return ok({ resolved_count: count }, { requestId });
}
