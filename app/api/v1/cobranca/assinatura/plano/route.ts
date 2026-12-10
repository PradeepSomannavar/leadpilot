/**
 * POST /api/v1/cobranca/assinatura/plano — the company changes plans (spec §7e):
 * the SAME path as the owner's card (`lib/billing/switch.ts`).
 */
import { randomUUID } from "node:crypto";

import type { NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { providerLimitPerOrg } from "@/lib/billing/failures";
import { switchOrganizationPlan } from "@/lib/billing/switch";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { isModuleEnabled } from "@/lib/installation/modulos";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

const bodySchema = z.strictObject({ plano_id: z.string().uuid() });

export async function POST(req: NextRequest) {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;
  const requestId = randomUUID();
  const authz = await requireRole("admin", { requestId, resource: "cobranca_assinaturas", permiteOrgSuspensa: true });
  if (!authz.ok) return authz.response;
  const admin = createAdminClient();
  if (!(await isModuleEnabled(admin, "cobranca"))) return fail("not_found", "Not found", 404, { requestId });
  const parsedBody = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsedBody.success) return fail("validation_failed", "Choose a plan.", 400, { requestId, details: parsedBody.error.flatten() });

  const orgId = authz.org.orgId;
  if (!(await providerLimitPerOrg(orgId))) {
    return fail("rate_limited", "Too many attempts in a row. Wait a minute and try again.", 429, { requestId, headers: { "Retry-After": "60" } });
  }
  const r = await switchOrganizationPlan(admin, orgId, parsedBody.data.plano_id);
  if (!r.ok) return fail(r.code, r.message, r.status, { requestId, ...(r.details === undefined ? {} : { details: r.details }) });
  if (r.changed) {
    void audit({
      action: "cobranca.plano_trocado",
      actorUserId: authz.user.id,
      organizationId: orgId,
      resourceType: "cobranca_assinatura",
      resourceId: orgId,
      requestId,
      metadata: { de: r.de, para: parsedBody.data.plano_id, quando: r.quando },
    });
  }
  return ok(
    { changed: r.changed, quando: r.quando, plano_id: r.planoId, plano_agendado_id: r.planoAgendadoId, vale_a_partir_de: r.valeAPartirDe, url_pagamento: r.urlPagamento ?? null },
    { requestId },
  );
}
