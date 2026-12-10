import { requireSupportWrite } from "@/lib/impersonate/support";
/**
 * PUT /api/v1/attendants/sector/[user_id] — assigns the attendant's SECTORS.
 * Manager+.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { ok, fail } from "@/lib/api/wrappers";
import { ApiError } from "@/lib/api/types";
import { audit } from "@/lib/audit";
import { ifDepartmentsDisabled } from "@/lib/customer-service/sectors-module";
import { requireRole } from "@/lib/auth/require-role";
import { sectorAssignmentSchema, validateRequest } from "@/lib/schemas";
import { createAdminClient } from "@/lib/supabase/admin";
import { translate } from "@/lib/i18n/dicionario";

export const dynamic = "force-dynamic";

export async function PUT(
  req: NextRequest,
  ctx: { params: Promise<{ user_id: string }> },
): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const disabledResponse = await ifDepartmentsDisabled(requestId);
  if (disabledResponse) return disabledResponse;
  const authz = await requireRole("manager", { requestId, resource: "attendant_sector_members" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => translate(text, authz.user.idioma);
  const orgId = authz.org.orgId;
  const { user_id: targetUserId } = await ctx.params;

  let input;
  try {
    input = await validateRequest(sectorAssignmentSchema, req);
  } catch (err) {
    if (err instanceof ApiError) {
      return fail(err.code, err.message, err.status, {
        details: err.details as Record<string, unknown> | undefined,
        requestId,
      });
    }
    throw err;
  }

  // Deduplicated list: the client may send the same ID twice while assigning
  // and unassigning; the set is what matters.
  const desiredSectorIds = [...new Set(input.sector_ids)];

  const admin = createAdminClient();

  const { data: member, error: memberErr } = await admin
    .from("user_organizations")
    .select("user_id")
    .eq("organization_id", orgId)
    .eq("user_id", targetUserId)
    .is("revoked_at", null)
    .maybeSingle();
  if (memberErr) return fail("internal_error", memberErr.message, 500, { requestId });
  if (!member) return fail("not_found", t("Agent not found in the organization."), 404, { requestId });

  // Every requested sector must belong to THIS organization. One query, and the
  // count completes the check — the composite FK would reject it anyway, but …
  if (desiredSectorIds.length > 0) {
    const { data: sectors, error: sectorsError } = await admin
      .from("attendant_sectors")
      .select("id")
      .eq("organization_id", orgId)
      .in("id", desiredSectorIds);
    if (sectorsError) return fail("internal_error", sectorsError.message, 500, { requestId });
    if ((sectors ?? []).length !== desiredSectorIds.length) {
      return fail("not_found", t("Sector not found."), 404, { requestId });
    }
  }

  const { data: previousAssignments, error: previousAssignmentsError } = await admin
    .from("attendant_sector_members")
    .select("sector_id")
    .eq("organization_id", orgId)
    .eq("user_id", targetUserId);
  if (previousAssignmentsError) return fail("internal_error", previousAssignmentsError.message, 500, { requestId });
  const before = (previousAssignments ?? []).map((r) => r.sector_id).sort();

  const after = [...desiredSectorIds].sort();

  // Nothing changed: this is not a mutation, so it is not audited.
  if (before.join(",") !== after.join(",")) {
    if (desiredSectorIds.length > 0) {
      const now = new Date().toISOString();
      const { error: upsertErr } = await admin
        .from("attendant_sector_members")
        .upsert(
          desiredSectorIds.map((sectorId) => ({
            organization_id: orgId,
            user_id: targetUserId,
            sector_id: sectorId,
            updated_at: now,
          })),
          { onConflict: "organization_id,user_id,sector_id" },
        );
      if (upsertErr) return fail("internal_error", upsertErr.message, 500, { requestId });
    }

    // Anything left over is removed: the received list is the source of truth. An empty list = delete all
    // the person's assignments.
    let removal = admin
      .from("attendant_sector_members")
      .delete()
      .eq("organization_id", orgId)
      .eq("user_id", targetUserId);
    if (desiredSectorIds.length > 0) {
      removal = removal.not("sector_id", "in", `(${desiredSectorIds.join(",")})`);
    }
    const { error: deleteErr } = await removal;
    if (deleteErr) return fail("internal_error", deleteErr.message, 500, { requestId });

    void audit({
      action: "attendant.sector_assigned",
      actorUserId: authz.user.id,
      organizationId: orgId,
      resourceType: "attendant_sector_members",
      resourceId: targetUserId,
      requestId,
      bypassedRls: true,
      metadata: {
        target_user_id: targetUserId,
        from_sector_ids: before,
        to_sector_ids: after,
      },
    });
  }

  return ok({ user_id: targetUserId, sector_ids: after }, { requestId });
}
