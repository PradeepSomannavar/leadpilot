import { requireSupportWrite } from "@/lib/impersonate/support";
/**
 * PATCH  /api/v1/attendants/sectors/[id] — renames / updates description (manager+).
 * DELETE /api/v1/attendants/sectors/[id] — deletes the sector (manager+).
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";

import { ok, fail } from "@/lib/api/wrappers";
import { ApiError } from "@/lib/api/types";
import { audit } from "@/lib/audit";
import { ifDepartmentsDisabled } from "@/lib/customer-service/setores-modulo";
import { requireRole } from "@/lib/auth/require-role";
import { sectorPatchSchema, validateRequest } from "@/lib/schemas";
import { createAdminClient } from "@/lib/supabase/admin";
import { translate } from "@/lib/i18n/dicionario";

export const dynamic = "force-dynamic";

const SELECT_COLS = "id, name, description, color, created_at, updated_at";
const idSchema = z.string().uuid();

export async function PATCH(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const disabledResponse = await ifDepartmentsDisabled(requestId);
  if (disabledResponse) return disabledResponse;
  const authz = await requireRole("manager", { requestId, resource: "attendant_sectors" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => translate(text, authz.user.idioma);

  const { id } = await ctx.params;
  if (!idSchema.safeParse(id).success) {
    return fail("not_found", t("Sector not found."), 404, { requestId });
  }

  let input;
  try {
    input = await validateRequest(sectorPatchSchema, req);
  } catch (err) {
    if (err instanceof ApiError) {
      return fail(err.code, err.message, err.status, {
        details: err.details as Record<string, unknown> | undefined,
        requestId,
      });
    }
    throw err;
  }

  const admin = createAdminClient();

  // The audit trail records the color FROM/TO. "The queue got painted" without the previous shade does not
  // answer the question the audit is meant to answer ("who changed what, …
  let previousColor: string | null = null;
  if ("color" in input) {
    const { data: current, error: currentError } = await admin
      .from("attendant_sectors")
      .select("color")
      .eq("organization_id", authz.org.orgId)
      .eq("id", id)
      .maybeSingle();
    if (currentError) return fail("internal_error", currentError.message, 500, { requestId });
    if (!current) return fail("not_found", t("Sector not found."), 404, { requestId });
    previousColor = (current as { color: string | null }).color;
  }

  const { data: row, error } = await admin
    .from("attendant_sectors")
    .update({ ...input, updated_at: new Date().toISOString() })
    .eq("organization_id", authz.org.orgId)
    .eq("id", id)
    .select(SELECT_COLS)
    .maybeSingle();

  if (error) {
    if (error.code === "23505") {
      return fail("sector_name_taken", t("A sector with this name already exists."), 409, { requestId });
    }
    return fail("internal_error", error.message, 500, { requestId });
  }
  if (!row) return fail("not_found", t("Sector not found."), 404, { requestId });

  void audit({
    action: "attendant.sector_updated",
    actorUserId: authz.user.id,
    organizationId: authz.org.orgId,
    resourceType: "attendant_sectors",
    resourceId: id,
    requestId,
    bypassedRls: true,
    metadata: {
      fields_changed: Object.keys(input),
      name: row.name,
      // Only when the color changed: a name-only PATCH does not get a color pair.
      ...("color" in input
        ? { color_from: previousColor, color_to: (row as { color: string | null }).color }
        : {}),
    },
  });

  return ok(row, { requestId });
}

export async function DELETE(
  _req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const disabledResponse = await ifDepartmentsDisabled(requestId);
  if (disabledResponse) return disabledResponse;
  const authz = await requireRole("manager", { requestId, resource: "attendant_sectors" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => translate(text, authz.user.idioma);

  const { id } = await ctx.params;
  if (!idSchema.safeParse(id).success) {
    return fail("not_found", t("Sector not found."), 404, { requestId });
  }

  const admin = createAdminClient();
  const { data: members, error: membersError } = await admin
    .from("attendant_sector_members")
    .select("user_id")
    .eq("organization_id", authz.org.orgId)
    .eq("sector_id", id);
  if (membersError) return fail("internal_error", membersError.message, 500, { requestId });

  const { data: row, error } = await admin
    .from("attendant_sectors")
    .delete()
    .eq("organization_id", authz.org.orgId)
    .eq("id", id)
    .select("id, name")
    .maybeSingle();
  if (error) return fail("internal_error", error.message, 500, { requestId });
  if (!row) return fail("not_found", t("Sector not found."), 404, { requestId });

  void audit({
    action: "attendant.sector_deleted",
    actorUserId: authz.user.id,
    organizationId: authz.org.orgId,
    resourceType: "attendant_sectors",
    resourceId: id,
    requestId,
    bypassedRls: true,
    metadata: {
      name: row.name,
      released_user_ids: (members ?? []).map((m) => m.user_id),
    },
  });

  return ok({ id: row.id, deleted: true }, { requestId });
}
