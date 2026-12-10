/**
 * POST /api/v1/admin/tenants/[id]/assinatura/prazo — "Extend the deadline to DD/MM"
 * (reseller billing spec §7g, D-6).
 */
import { type NextRequest } from "next/server";
import { randomUUID } from "node:crypto";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import {
  platformAdminWriteFailure,
  requirePlatformAdminWrite,
  type PlatformAdminContext,
} from "@/lib/auth/requirePlatformAdmin";
import { readTenantOrganization, reactivateIfSuspendedForBilling } from "@/lib/billing/owner";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { isModuleEnabled } from "@/lib/installation/modulos";
import { createAdminClient } from "@/lib/supabase/admin";

const bodySchema = z.strictObject({ ate: z.string().datetime({ offset: true }) });
const MAX_EXTENSION_MS = 60 * 86_400_000;

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id: tenantId } = await params;
  const supportDenied = await requireSupportWrite(tenantId);
  if (supportDenied) return supportDenied;
  const requestId = randomUUID();

  let adminCtx: PlatformAdminContext;
  try {
    adminCtx = await requirePlatformAdminWrite();
  } catch (err) {
    return platformAdminWriteFailure(err, requestId);
  }

  const admin = createAdminClient();
  if (!(await isModuleEnabled(admin, "cobranca")) || !z.string().uuid().safeParse(tenantId).success) {
    return fail("not_found", "Not found", 404, { requestId });
  }

  const body = bodySchema.safeParse(await req.json().catch(() => null));
  if (!body.success) {
    return fail("validation_failed", "Enter the due date", 400, { requestId, details: body.error.flatten() });
  }
  const nowMs = Date.now();
  const deadline = new Date(body.data.ate);
  if (deadline.getTime() <= nowMs || deadline.getTime() > nowMs + MAX_EXTENSION_MS) {
    return fail("validation_failed", "The deadline must be between now and 60 days.", 422, { requestId });
  }

  const org = await readTenantOrganization(admin, tenantId);
  if (org === "erro") return fail("internal_error", "Couldn't read the company", 500, { requestId });
  if (!org) return fail("not_found", "Tenant not found", 404, { requestId });

  const { data: subscriptionRow, error } = await admin
    .from("cobranca_assinaturas")
    .update({ prazo_extra_ate: deadline.toISOString(), updated_at: new Date(nowMs).toISOString() })
    .eq("organization_id", tenantId)
    .select("organization_id")
    .maybeSingle();
  if (error) return fail("internal_error", "Couldn't save the due date", 500, { requestId });
  if (!subscriptionRow) {
    return fail("not_found", "This company has no subscription (it's exempt): there's nothing to extend.", 404, { requestId });
  }

  const reactivation = await reactivateIfSuspendedForBilling(admin, org, adminCtx.user.id);
  // The deadline has already been saved, so audit the change even if reactivation fails.
  void audit({
    action: "cobranca.prazo_concedido",
    actorUserId: adminCtx.user.id,
    actingAsPlatformAdmin: true,
    bypassedRls: true,
    organizationId: tenantId,
    resourceType: "cobranca_assinatura",
    resourceId: tenantId,
    requestId,
    metadata: { ate: deadline.toISOString(), reativada: reactivation?.reativada ?? false },
  });
  if (!reactivation) {
    return fail("internal_error", "The due date was saved, but reactivation failed. Try again.", 500, { requestId });
  }
  return ok({ prazo_extra_ate: deadline.toISOString(), reativada: reactivation.reativada }, { requestId });
}
