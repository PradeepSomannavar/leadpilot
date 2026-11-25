/**
  * GET/POST /api/v1/cron/media-leitura-adiada — the description goes back to the deferred
  * photo when the company gains someone to read it.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { getRequestPool } from "@/lib/agent-engine/db/request-pool";
import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { autorizaCron } from "@/lib/auth/cron-auth";
import { env } from "@/lib/env";
import { logger } from "@/lib/logger";
import {
  adiarSemLeitorLigado,
  haLeitorDaDescricao,
  JANELA_DO_CRON_DIAS,
  LOTE_DE_REABERTURA,
  organizacoesComLeituraAdiada,
  reabrirLeituraAdiada,
} from "@/lib/messaging/media/leitura-adiada";

export const dynamic = "force-dynamic";

async function handle(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  if (!autorizaCron(req)) {
    return fail("forbidden", "Cron secret missing or invalid.", 403, { requestId });
  }

  let pool: ReturnType<typeof getRequestPool>;
  let organizacoes: string[];
  try {
    pool = getRequestPool();
    organizacoes = await organizacoesComLeituraAdiada(pool);
  } catch (err) {
    const detalhe = err instanceof Error ? err.message : String(err);
    logger.error("[media-leitura-adiada] varredura falhou", { error: detalhe, requestId });
    return fail("internal_error", detalhe, 500, { requestId });
  }

  const travaLigada = adiarSemLeitorLigado(env.MEDIA_VISION_WITHOUT_READER);
  const porOrganizacao: Record<string, number> = {};
  let reabertas = 0;
  for (const organizationId of organizacoes) {
    // A company that fails doesn't hold up the others: the next run tries again.
    try {
      if (travaLigada && !(await haLeitorDaDescricao(pool, organizationId))) continue;
      const n = await reabrirLeituraAdiada(pool, organizationId, {
        limite: LOTE_DE_REABERTURA,
        ...(travaLigada ? { maxIdadeDias: JANELA_DO_CRON_DIAS } : {}),
      });
      if (n > 0) {
        porOrganizacao[organizationId] = n;
        reabertas += n;
      }
    } catch (err) {
      logger.error("[media-leitura-adiada] reabertura falhou", {
        organization_id: organizationId,
        error: err instanceof Error ? err.message : String(err),
        requestId,
      });
    }
  }

  // A run that reopened nothing isn't a mutation and doesn't take an audit line.
  if (reabertas > 0) {
    void audit({
      action: "media.deferred_reading_run",
      organizationId: null,
      bypassedRls: true,
      metadata: { reabertas, por_organizacao: porOrganizacao },
      requestId,
    });
  }

  return ok({ organizacoes: organizacoes.length, reabertas }, { requestId });
}

export const GET = handle;
export const POST = handle;
