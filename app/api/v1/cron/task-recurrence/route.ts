/** THE NEXT OCCURRENCE OF THE REPEATING TASK (#4595) — the sweep. */
import { randomUUID } from "node:crypto";

import type { NextRequest } from "next/server";

import { ok, fail } from "@/lib/api/wrappers";
import { autorizaCron } from "@/lib/auth/cron-auth";
import { portaDaAplicacao } from "@/lib/db";
import { logger } from "@/lib/logger";
import { idsDeOrgsParadas } from "@/lib/organizacao/operante";
import { createAdminClient } from "@/lib/supabase/admin";
import { gerarOcorrencias } from "@/lib/tarefas/recorrencia";

export const dynamic = "force-dynamic";

async function handle(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();

  if (!autorizaCron(req)) {
    return fail("forbidden", "Cron secret missing or invalid.", 403, { requestId });
  }

  try {
    // A stopped organization (suspended, redacted, archived) neither spends nor speaks —
    // its series stays stored and goes back to generating when the org returns.
    const paradas = new Set(await idsDeOrgsParadas(createAdminClient()));
    const resultado = await gerarOcorrencias(portaDaAplicacao(), new Date(), paradas);
    if (resultado.criadas > 0) {
      logger.info("[task-recurrence] ocorrências geradas", {
        ...resultado,
        orgs_paradas: paradas.size,
        requestId,
      });
    }
    return ok(resultado, { requestId });
  } catch (erro) {
    // A database failure is 500 and shows up in the log: the next run tries again, and
    // the unique index guarantees that trying again doesn't duplicate what was already born.
    logger.error("[task-recurrence] varredura falhou", {
      error: erro instanceof Error ? erro.message : String(erro),
      requestId,
    });
    return fail("internal_error", "Failed to generate the recurring tasks.", 500, { requestId });
  }
}

export async function GET(req: NextRequest): Promise<Response> {
  return handle(req);
}

export async function POST(req: NextRequest): Promise<Response> {
  return handle(req);
}
