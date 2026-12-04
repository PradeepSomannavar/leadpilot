/** THE RESELLER BILLING CRON (spec §8): hourly, through the scheduler. */
import { randomUUID } from "node:crypto";

import type { NextRequest } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { authorizeCron } from "@/lib/auth/cron-auth";
import { rodadaDaCobranca } from "@/lib/cobranca/rodada";
import { moduloLigado } from "@/lib/instalacao/modulos";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

async function handle(req: NextRequest) {
  const requestId = randomUUID();
  if (!authorizeCron(req)) return fail("forbidden", "Cron secret missing or invalid.", 403, { requestId });
  const admin = createAdminClient();
  if (!(await moduloLigado(admin, "cobranca"))) return ok({ pulado: "modulo_desligado" }, { requestId });

  const summary = await rodadaDaCobranca(admin);
  const effect = summary.relidas + summary.avisos + summary.suspensas + summary.reativadas + summary.canceladas + summary.avisosDeIa;
  if (effect > 0) {
    await audit({
      action: "cobranca.rodada",
      actorUserId: null,
      bypassedRls: true,
      resourceType: "cobranca",
      requestId,
      metadata: { ...summary },
    });
  }
  if (summary.falhas > 0) logger.warn("cobranca.rodada_com_falhas", { falhas: summary.falhas });
  return ok(summary, { requestId });
}

export const GET = handle;
export const POST = handle;
