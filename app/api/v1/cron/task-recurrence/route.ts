/** A PRÓXIMA OCORRÊNCIA DA TAREFA QUE SE REPETE (#4595) — a varredura. */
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
    // Organização parada (suspensa, redigida, arquivada) não gasta nem fala —
    // a série dela fica guardada e volta a gerar quando a org voltar.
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
    // Falha de banco é 500 e aparece no log: a rodada seguinte tenta de novo, e
    // o índice único garante que tentar de novo não duplica o que já nasceu.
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
