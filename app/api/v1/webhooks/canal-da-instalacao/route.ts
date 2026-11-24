/**
 * POST /api/v1/webhooks/canal-da-instalacao — the entry of the installation's SINGLE
 * webhook, through which the events of ALL connected numbers arrive with one …
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import { resolverEntradaDaInstalacao } from "@/lib/channels/entrada-da-instalacao";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";

import { processarEntradaDoCanal } from "../_entrada-do-canal";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const rawBody = await req.text();
  const admin = createAdminClient();

  let entrada: Awaited<ReturnType<typeof resolverEntradaDaInstalacao>>;
  try {
    entrada = await resolverEntradaDaInstalacao(admin, rawBody, req.headers);
  } catch (err) {
    // The route is public (the signature is what authenticates): the error detail stays
    // in the log, and the caller only receives that it failed.
    logger.error("[webhook-da-instalacao] busca da conexão falhou", {
      request_id: requestId,
      detail: err instanceof Error ? err.message : String(err),
    });
    return fail("internal_error", "lookup_failed", 500, { requestId });
  }

  if (entrada.tipo === "recusa") {
    if (entrada.status === 404) {
      return fail("not_found", "unknown webhook", 404, { requestId });
    }
    logger.warn("[webhook-da-instalacao] assinatura recusada", { request_id: requestId });
    return fail("unauthorized", entrada.motivo, 401, { requestId });
  }
  if (entrada.tipo === "ignorar") {
    return ok({ status: "ignored", reason: entrada.motivo }, { requestId });
  }

  return processarEntradaDoCanal(admin, {
    sessao: entrada.sessao,
    rawBody,
    headers: req.headers,
    secret: entrada.secret,
    requestId,
  });
}
