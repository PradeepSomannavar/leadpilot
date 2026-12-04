/**
  * GET/POST /api/v1/cron/webhook-replay — the message that didn't finish coming in
  * gets tried again, from the webhook file.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { authorizeCron } from "@/lib/auth/cron-auth";
import {
  reprocessarArquivoDeWebhooks,
  type ResultadoDoReplay,
} from "@/lib/channels/reprocessar-arquivo-de-webhook";
import { reprocessarEntradasAceitas } from "@/lib/channels/reprocessar-entradas-aceitas";
import { recursoOcioso } from "@/lib/cron/piso-ocioso";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

/** The steps that run AFTER the idle-floor gate, in file order. */
const PASSOS_DEPOIS_DO_PORTAO = [
  "const admin",
  "const agora",
  "let falhou",
  "let porQr",
  "try",
  "let aceitas",
  "try",
  "const result",
  "if (efeito(porQr) + efeito(aceitas) > 0)",
  "if (falhou)",
  "return",
] as const;
void PASSOS_DEPOIS_DO_PORTAO;

const EMPTY: ResultadoDoReplay = { lidas: 0, processadas: 0, ainda_falhando: 0, desistidas: 0 };

const efeito = (r: ResultadoDoReplay) => r.processadas + r.desistidas;

async function handle(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  if (!authorizeCron(req)) {
    return fail("forbidden", "Cron secret missing or invalid.", 403, { requestId });
  }

  // #3694 (credit: @webtecnica): with NO transitional row in the file, the
  // run came out empty in 143 of 144 ticks (measured in the issue).
  if (await recursoOcioso("webhook_replay")) return ok({ pulado: "recurso_ocioso" }, { requestId });

  const admin = createAdminClient();
  const agora = new Date();
  let falhou = false;

  let porQr: ResultadoDoReplay = EMPTY;
  try {
    porQr = await reprocessarArquivoDeWebhooks(admin, agora, requestId);
  } catch (err) {
    falhou = true;
    logger.error("[webhook-replay] falhou", { error: err instanceof Error ? err.message : String(err), requestId });
  }

  let aceitas: ResultadoDoReplay = EMPTY;
  try {
    aceitas = await reprocessarEntradasAceitas(admin, agora);
  } catch (err) {
    falhou = true;
    logger.error("[webhook-replay] entradas aceitas falharam", {
      error: err instanceof Error ? err.message : String(err),
      requestId,
    });
  }

  // The old format stays at the top (it's the one of the QR channel); the new half
  // goes in a key of its own, so whoever reads the audit knows which queue it came from.
  const result = { ...porQr, entradas_aceitas: aceitas };

  // A run that neither reprocessed nor gave up on anything isn't a mutation and doesn't audit.
  if (efeito(porQr) + efeito(aceitas) > 0) {
    void audit({
      action: "webhook.replay_run",
      organizationId: null,
      bypassedRls: true,
      metadata: result as unknown as Record<string, unknown>,
      requestId,
    });
  }

  if (falhou) return fail("internal_error", "Failed to replay webhooks.", 500, { requestId });
  return ok(result, { requestId });
}

export async function GET(req: NextRequest): Promise<Response> {
  return handle(req);
}

export async function POST(req: NextRequest): Promise<Response> {
  return handle(req);
}
