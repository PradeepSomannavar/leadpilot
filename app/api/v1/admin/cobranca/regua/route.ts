/**
 * PATCH /api/v1/admin/cobranca/regua — the only writer of
 * `COBRANCA_TOLERANCIA_DIAS` (reseller billing spec §7g, §10, D-5). …
 */
import { randomUUID } from "node:crypto";

import type { NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import {
  platformAdminWriteFailure,
  requirePlatformAdminWrite,
  type PlatformAdminContext,
} from "@/lib/auth/requirePlatformAdmin";
import { MAX_GRACE_PERIOD_DAYS, MIN_GRACE_PERIOD_DAYS, gracePeriodDays } from "@/lib/billing/configuracao";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { saveFromScreen } from "@/lib/installation/config";
import { isModuleEnabled } from "@/lib/installation/modulos";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

const bodySchema = z.strictObject({
  tolerancia_dias: z.number().int().min(MIN_GRACE_PERIOD_DAYS).max(MAX_GRACE_PERIOD_DAYS),
});

export async function PATCH(req: NextRequest) {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;
  const requestId = randomUUID();
  let ctx: PlatformAdminContext;
  try {
    ctx = await requirePlatformAdminWrite();
  } catch (err) {
    return platformAdminWriteFailure(err, requestId);
  }
  if (!(await isModuleEnabled(createAdminClient(), "cobranca"))) return fail("not_found", "Not found", 404, { requestId });
  const body = bodySchema.safeParse(await req.json().catch(() => null));
  if (!body.success) {
    return fail("validation_failed", "The grace period goes from 5 to 30 days.", 422, { requestId, details: body.error.flatten() });
  }
  const next = body.data.tolerancia_dias;
  const de = await gracePeriodDays();
  const saved = await saveFromScreen("COBRANCA_TOLERANCIA_DIAS", String(next), { ehSegredo: false, ator: ctx.user.id });
  if (!saved.ok) return fail("internal_error", "Couldn't save the dunning schedule.", 500, { requestId });
  void audit({
    action: "cobranca.regua_salva",
    actorUserId: ctx.user.id,
    actingAsPlatformAdmin: true,
    bypassedRls: true,
    resourceType: "platform_config",
    requestId,
    metadata: { de, para: next },
  });
  return ok({ tolerancia_dias: next }, { requestId });
}
