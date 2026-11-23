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
  falhaDaEscritaDePlatformAdmin,
  requirePlatformAdminEscrita,
  type PlatformAdminContext,
} from "@/lib/auth/requirePlatformAdmin";
import { TOLERANCIA_MAXIMA_DIAS, TOLERANCIA_MINIMA_DIAS, toleranciaDias } from "@/lib/cobranca/configuracao";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { gravarPelaTela } from "@/lib/instalacao/config";
import { moduloLigado } from "@/lib/instalacao/modulos";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

const bodySchema = z.strictObject({
  tolerancia_dias: z.number().int().min(TOLERANCIA_MINIMA_DIAS).max(TOLERANCIA_MAXIMA_DIAS),
});

export async function PATCH(req: NextRequest) {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;
  const requestId = randomUUID();
  let ctx: PlatformAdminContext;
  try {
    ctx = await requirePlatformAdminEscrita();
  } catch (err) {
    return falhaDaEscritaDePlatformAdmin(err, requestId);
  }
  if (!(await moduloLigado(createAdminClient(), "cobranca"))) return fail("not_found", "Not found", 404, { requestId });
  const body = bodySchema.safeParse(await req.json().catch(() => null));
  if (!body.success) {
    return fail("validation_failed", "The grace period goes from 5 to 30 days.", 422, { requestId, details: body.error.flatten() });
  }
  const next = body.data.tolerancia_dias;
  const de = await toleranciaDias();
  const saved = await gravarPelaTela("COBRANCA_TOLERANCIA_DIAS", String(next), { ehSegredo: false, ator: ctx.user.id });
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
