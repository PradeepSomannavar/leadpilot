import { requireSupportWrite } from "@/lib/impersonate/support";
/** POST /api/v1/team/[user_id]/reactivate — gives a revoked member their access back. */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { invalidarUsuario } from "@/lib/auth/cache-curto";
import { requireRole } from "@/lib/auth/require-role";
import { traduzirLimiteDoPlano } from "@/lib/cobranca/limites";
import { createClient } from "@/lib/supabase/server";
import { traduzir } from "@/lib/i18n/dicionario";

export const dynamic = "force-dynamic";

export async function POST(
  _req: NextRequest,
  ctx: { params: Promise<{ user_id: string }> },
): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const { user_id: targetUserId } = await ctx.params;

  const authz = await requireRole("admin", { requestId, resource: "team" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => traduzir(text, authz.user.idioma);
  const { user: authUser, org: activeOrg } = authz;

  const supabase = await createClient();

  const { data: target, error: fetchErr } = await supabase
    .from("user_organizations")
    .select("id, user_id, role, revoked_at")
    .eq("organization_id", activeOrg.orgId)
    .eq("user_id", targetUserId)
    .maybeSingle();
  if (fetchErr) return fail("internal_error", fetchErr.message, 500, { requestId });
  if (!target) return fail("not_found", t("Member not found."), 404, { requestId });

  // Idempotent, in the same shape `revoke` uses for the symmetric case: two
  // clicks in a row must not become an error in the administrator's face.
  if (!target.revoked_at) {
    return ok({ user_id: targetUserId, already_active: true }, { requestId });
  }

  // #3696: dropping the snapshot BEFORE the write closes the window in which a screen
  // that updates "live" (event → `router.refresh`) asks for the old value in …
  invalidarUsuario(targetUserId);

  const nowIso = new Date().toISOString();
  const { error: updErr } = await supabase
    .from("user_organizations")
    .update({ revoked_at: null, updated_at: nowIso })
    .eq("id", target.id);
  if (updErr) {
    // The plan's seat trigger (billing spec §5) refuses with PT402 when giving
    // this person back would go over the ceiling — it is guidance for whoever clicked.
    const planLimit = traduzirLimiteDoPlano(updErr, authz.user.idioma);
    if (planLimit) return fail(planLimit.code, planLimit.message, 409, { requestId, details: planLimit.details });
    return fail("internal_error", updErr.message, 500, { requestId });
  }

  // #3696: the membership is valid again now — this person's cached snapshot
  // (which said "no organization") must drop along with it.
  invalidarUsuario(targetUserId);

  await audit({
    action: "member.reactivated",
    actorUserId: authUser.id,
    organizationId: activeOrg.orgId,
    resourceType: "membership",
    resourceId: target.id,
    requestId,
    metadata: { target_user_id: targetUserId, restored_role: target.role },
  });

  return ok({ user_id: targetUserId, reactivated_at: nowIso }, { requestId });
}
