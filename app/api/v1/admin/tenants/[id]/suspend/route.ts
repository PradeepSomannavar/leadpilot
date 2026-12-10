import { requireSupportWrite } from "@/lib/impersonate/support";
/** POST /api/v1/admin/tenants/[id]/suspend (S-11.08) */
import { type NextRequest } from "next/server";
import { randomUUID } from "node:crypto";
import { z } from "zod";

import {
  platformAdminWriteFailure,
  requirePlatformAdminWrite,
  type PlatformAdminContext,
} from "@/lib/auth/requirePlatformAdmin";
import type { SuspensionType } from "@/lib/organization/operante";
import { createAdminClient } from "@/lib/supabase/admin";
import { invalidateOrganization } from "@/lib/auth/short-lived-cache";
import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";

const bodySchema = z.object({
  reason: z
    .string()
    .min(10, "The reason must have at least 10 characters")
    .max(500, "The reason must have at most 500 characters"),
});
const resultSchema = z.object({ changed: z.boolean(), motivo: z.string().optional() });
const RETRY_MESSAGE = "Another operation is in progress for this company. Try again in a moment.";
const KIND: SuspensionType = "administrativa";

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const supportDenied = await requireSupportWrite((await params).id);
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const { id: tenantId } = await params;

  let adminCtx: PlatformAdminContext;
  try {
    adminCtx = await requirePlatformAdminWrite();
  } catch (err) {
    return platformAdminWriteFailure(err, requestId);
  }

  let body: z.infer<typeof bodySchema>;
  try {
    body = bodySchema.parse(await req.json());
  } catch {
    return fail("validation_failed", "Invalid request body", 400, { requestId });
  }

  const admin = createAdminClient();
  // Only for the 404 and the audit slug; the function decides and writes.
  const { data: org, error: orgError } = await admin
    .from("organizations")
    .select("id, slug")
    .eq("id", tenantId)
    .maybeSingle();
  if (orgError || !org) {
    return fail("not_found", "Tenant not found", 404, { requestId });
  }

  const { data, error } = await admin.rpc("fn_suspender_organizacao", {
    p_org: tenantId,
    p_kind: KIND,
    p_motivo: body.reason,
    p_ator: adminCtx.user.id,
  });
  // 40001 = `appointment_notice_busy`: clearing the queue notifies Meet with
  // a NO-WAIT lock; waiting there while holding the org row `for update` is risky.
  if (error?.code === "40001") {
    return fail("retry_later", RETRY_MESSAGE, 409, { requestId });
  }
  const result = resultSchema.safeParse(data);
  if (error || !result.success) {
    return fail("internal_error", "Failed to suspend tenant", 500, { requestId });
  }

  if (result.data.changed) {
    void audit({
      action: "tenant.suspended",
      actorUserId: adminCtx.user.id,
      actingAsPlatformAdmin: true,
      bypassedRls: true,
      organizationId: tenantId,
      resourceType: "organization",
      resourceId: tenantId,
      requestId,
      metadata: { tenant_id: tenantId, tenant_slug: org.slug, suspended_by: adminCtx.user.id, reason: body.reason, kind: KIND },
    });
  }

  // #3696: `org_status` is part of each member's permission snapshot;
  invalidateOrganization(tenantId);

  return ok(result.data, { requestId });
}
