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

  // O lote é ajustável pela URL para o PRIMEIRO dia, que é o caso incomum:
  const url = new URL(req.url);
  const pedido = Number.parseInt(url.searchParams.get("lote") ?? "", 10);
  const lote =
    Number.isFinite(pedido) && pedido > 0 ? Math.min(pedido, LOTE_MAXIMO) : LOTE_PADRAO;

  const admin = createAdminClient();

  // O ARQUIVO FORENSE primeiro, e ele tem tratamento PRÓPRIO (issue #1769).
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
    // O que o passo 1 (o esvaziamento) conseguiu antes do DELETE recusado.
    arquivo =
      err instanceof ErroAoApagarLinhasVelhas
        ? err.parcial
        : { esvaziadas: 0, apagadas: 0, temMais: false };
    falhaDoArquivo = detalhe;
    // A LINHA DE TRILHA é chamada AQUI, dentro do `catch`, e não de uma
    // função fora — e isso não é estilo.
    registraFalhaDePoda("arquivo de webhooks", err, requestId);
    void audit(linhaDeFalhaDePoda("webhook_events_log", detalhe, requestId));
    avisaSentry(err, requestId, "webhook_events_log");
  }

  // O HISTÓRICO de captação (`webhook_lead_captures`) roda no MESMO tique, e
  // não num cron novo:
  let captacao: Awaited<ReturnType<typeof podarHistoricoDeCaptacao>>;
  try {
    captacao = await podarHistoricoDeCaptacao(admin, {
      // A STRING crua, e não um número já coagido: quem interpreta é
      // `lib/retencao/politica.ts`, que sabe resolver lixo para o lado seguro E …
      diasBrutos: env.LEAD_CAPTURE_RETENTION_DAYS,
      lote,
    });
  } catch (err) {
    const detalhe = err instanceof Error ? err.message : String(err);
    // A LINHA DE TRILHA dentro do `catch`, pelo mesmo motivo da poda de cima —
    // o guarda de classe reconhece a condição andando para cima a partir da …
    void audit(linhaDeFalhaDePoda("webhook_lead_captures", detalhe, requestId));
    registraFalhaDePoda("captação", err, requestId);
    avisaSentry(err, requestId, "webhook_lead_captures");
    // 500, como `data-retention` e `media-retention` respondem quando uma
    // poda falha:
    return fail("internal_error", "webhook_lead_captures_retention_failed", 500, {
      requestId,
      details: {
        erro: detalhe.slice(0, 300),
        arquivo_forense: arquivo,
        // Quando as DUAS podas falham na mesma rodada, isto é o que separa
        // uma da outra na tela do operador:
        arquivo_forense_falhou: falhaDoArquivo,
      },
    });
  }

  // A captação passou e o arquivo forense não. A rodada responde 500 pelo
  // MESMO motivo de quando a captação falha — a poda que segura o espaço é a …
  if (falhaDoArquivo) {
    return fail("internal_error", "webhook_events_log_retention_failed", 500, {
      requestId,
      details: { erro: falhaDoArquivo.slice(0, 300), arquivo_forense: arquivo, captacao },
    });
  }

  return ok({ ...arquivo, captacao }, { requestId });
}

/**
 * A LINHA DE TRILHA de uma poda que falhou, no formato de `reportAuditFailure`
 * (`lib/audit/index.ts`) e o mesmo das podas irmãs do `data-retention`.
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
 * O LOG estruturado de uma poda que falhou — o primeiro dos três canais e o
 * que existe sempre, porque é o único que não depende de serviço nenhum.
 */
function registraFalhaDePoda(rotulo: string, err: unknown, requestId: string): void {
  logger.error(`[webhook-log-retention] a poda de ${rotulo} falhou`, {
    error: err instanceof Error ? err.message : String(err),
    request_id: requestId,
  });
}

/**
 * O SENTRY — o terceiro canal, e o único que sobrevive a um contêiner cujo
 * stdout ninguém lê.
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
