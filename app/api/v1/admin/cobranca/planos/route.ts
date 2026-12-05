/**
 * POST /api/v1/admin/cobranca/planos — the installation owner creates a billing
 * plan (reseller billing spec §2.2, §7g).
 */
import { type NextRequest } from "next/server";
import { randomUUID } from "node:crypto";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import {
  platformAdminWriteFailure,
  requirePlatformAdminWrite,
  type PlatformAdminContext,
} from "@/lib/auth/requirePlatformAdmin";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { installationProvider } from "@/lib/cobranca/configuracao";
import { ASAAS_CURRENCIES } from "@/lib/cobranca/vocabulario";
import { isModuleEnabled } from "@/lib/instalacao/modulos";
import { COLUNAS_DO_PLANO, novoPlanoSchema } from "@/lib/schemas/cobranca-plano";
import { createAdminClient } from "@/lib/supabase/admin";

export async function POST(req: NextRequest) {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;
  const requestId = randomUUID();

  let adminCtx: PlatformAdminContext;
  try {
    adminCtx = await requirePlatformAdminWrite();
  } catch (err) {
    return platformAdminWriteFailure(err, requestId);
  }

  const admin = createAdminClient();
  if (!(await isModuleEnabled(admin, "cobranca"))) return fail("not_found", "Not found", 404, { requestId });

  const body = novoPlanoSchema.safeParse(await req.json().catch(() => null));
  if (!body.success) {
    return fail("validation_failed", "Invalid plan", 400, { requestId, details: body.error.flatten() });
  }
  // Migration 9332: Asaas has no currency support and would charge the amount as BRL.
  // When connected, non-BRL plans are rejected here with a clear message, not at checkout.
  const moeda = body.data.moeda ?? "BRL";
  if (!ASAAS_CURRENCIES.includes(moeda) && (await installationProvider()) === "asaas") {
    return fail("validation_failed", "Asaas only charges in reais. For dollars or euros, connect Stripe.", 422, { requestId });
  }

  const { data: plano, error } = await admin
    .from("cobranca_planos")
    .insert({ ...body.data, updated_by: adminCtx.user.id })
    .select(COLUNAS_DO_PLANO)
    .single();
  if (error?.code === "23505") {
    return fail("state_conflict", "There's already a sign-up plan. Unmark the other one first.", 409, { requestId });
  }
  if (error || !plano) return fail("internal_error", "Couldn't save the plan", 500, { requestId });

  void audit({
    action: "cobranca.plano_salvo",
    actorUserId: adminCtx.user.id,
    actingAsPlatformAdmin: true,
    bypassedRls: true,
    resourceType: "cobranca_plano",
    resourceId: plano.id,
    requestId,
    metadata: { criado: true, ...body.data },
  });
  return ok(plano, { status: 201, requestId });
}
