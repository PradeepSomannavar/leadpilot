/** GET /api/v1/cron/webhook-log-retention */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import {
  ErroAoApagarLinhasVelhas,
  LOTE_PADRAO,
  type ResultadoDaPoda,
  podarArquivoDeWebhooks,
} from "@/lib/channels/retencao-do-arquivo";
import { podarHistoricoDeCaptacao } from "@/lib/webhooks/retencao-da-captacao";
import { env } from "@/lib/env";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";
import { autorizaCron } from "@/lib/auth/cron-auth";

export const dynamic = "force-dynamic";

const LOTE_MAXIMO = 5_000;

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();

  if (!autorizaCron(req)) {
    return fail("forbidden", "Cron secret missing or invalid.", 403, { requestId });
  }

  // The batch is adjustable through the URL for the FIRST day, which is the unusual case:
  const url = new URL(req.url);
  const pedido = Number.parseInt(url.searchParams.get("lote") ?? "", 10);
  const lote =
    Number.isFinite(pedido) && pedido > 0 ? Math.min(pedido, LOTE_MAXIMO) : LOTE_PADRAO;

  const admin = createAdminClient();

  // The FORENSIC FILE first, and it has its OWN handling (issue #1769).
  let arquivo: ResultadoDaPoda;
  let falhaDoArquivo: string | null = null;
  try {
    arquivo = await podarArquivoDeWebhooks(admin, {
      diasComCorpo: env.WEBHOOK_LOG_BODY_RETENTION_DAYS,
      diasParaApagar: env.WEBHOOK_LOG_ROW_RETENTION_DAYS,
      lote,
    });
  } catch (err) {
    const detalhe = err instanceof Error ? err.message : String(err);
    // What step 1 (the emptying) managed before the refused DELETE.
    arquivo =
      err instanceof ErroAoApagarLinhasVelhas
        ? err.parcial
        : { esvaziadas: 0, apagadas: 0, temMais: false };
    falhaDoArquivo = detalhe;
    // The TRAIL LINE is called HERE, inside the `catch`, and not from an
    // outside function — and that isn't style.
    registraFalhaDePoda("arquivo de webhooks", err, requestId);
    void audit(linhaDeFalhaDePoda("webhook_events_log", detalhe, requestId));
    avisaSentry(err, requestId, "webhook_events_log");
  }

  // The CAPTURE HISTORY (`webhook_lead_captures`) runs on the SAME tick, and
  // not in a new cron:
  let captacao: Awaited<ReturnType<typeof podarHistoricoDeCaptacao>>;
  try {
    captacao = await podarHistoricoDeCaptacao(admin, {
      // The RAW STRING, and not an already-coerced number: whoever interprets it is
      // `lib/retencao/politica.ts`, which knows how to resolve garbage to the safe side AND …
      diasBrutos: env.LEAD_CAPTURE_RETENTION_DAYS,
      lote,
    });
  } catch (err) {
    const detalhe = err instanceof Error ? err.message : String(err);
    // The TRAIL LINE inside the `catch`, for the same reason as the purge above —
    // the class guard recognizes the condition by walking up from the …
    void audit(linhaDeFalhaDePoda("webhook_lead_captures", detalhe, requestId));
    registraFalhaDePoda("captação", err, requestId);
    avisaSentry(err, requestId, "webhook_lead_captures");
    // 500, as `data-retention` and `media-retention` respond when a
    // purge fails:
    return fail("internal_error", "webhook_lead_captures_retention_failed", 500, {
      requestId,
      details: {
        erro: detalhe.slice(0, 300),
        arquivo_forense: arquivo,
        // When the TWO purges fail in the same run, this is what separates
        // one from the other on the operator's screen:
        arquivo_forense_falhou: falhaDoArquivo,
      },
    });
  }

  // The capture passed and the forensic file did not. The run answers 500 for
  // the SAME reason as when the capture fails — the purge that holds the space is the …
  if (falhaDoArquivo) {
    return fail("internal_error", "webhook_events_log_retention_failed", 500, {
      requestId,
      details: { erro: falhaDoArquivo.slice(0, 300), arquivo_forense: arquivo, captacao },
    });
  }

  return ok({ ...arquivo, captacao }, { requestId });
}

/**
 * The TRAIL LINE of a purge that failed, in the format of `reportAuditFailure`
 * (`lib/audit/index.ts`) and the same as the sister purges of `data-retention`.
 */
function linhaDeFalhaDePoda(poda: string, detalhe: string, requestId: string) {
  return {
    action: "retention.sweep_run" as const,
    organizationId: null,
    bypassedRls: true,
    metadata: {
      origem: "webhook-log-retention",
      poda,
      falhou: true,
      erro: detalhe.slice(0, 300),
    },
    requestId,
  };
}

/**
  * The structured LOG of a purge that failed — the first of the three channels and the
  * one that always exists, because it's the only one that depends on no service at all.
 */
function registraFalhaDePoda(rotulo: string, err: unknown, requestId: string): void {
  logger.error(`[webhook-log-retention] a poda de ${rotulo} falhou`, {
    error: err instanceof Error ? err.message : String(err),
    request_id: requestId,
  });
}

/**
  * SENTRY — the third channel, and the only one that survives a container whose
  * stdout nobody reads.
 */
function avisaSentry(err: unknown, requestId: string, poda: string): void {
  const detalhe = err instanceof Error ? err.message : String(err);
  void import("@sentry/nextjs")
    .then((Sentry) => {
      Sentry.captureException(err instanceof Error ? err : new Error(detalhe), {
        level: "error",
        tags: { subsystem: "retencao", poda },
        extra: { request_id: requestId },
      });
    })
    .catch(() => {
      /* sem Sentry configurado: o logger.error e a linha de trilha bastam */
    });
}
