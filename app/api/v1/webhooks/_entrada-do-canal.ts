/** What the TWO channel entries do after knowing whose event it is: */
import type { SupabaseClient } from "@supabase/supabase-js";
import { after } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import { abrirArquivoDoWebhook, fecharArquivoDoWebhook } from "@/lib/channels/arquivo-de-webhook";
import { aceitarEntrada, processarDepoisDaResposta } from "@/lib/channels/entrada-aceita";
import {
  handleInboundWebhook,
  inboundPayloadBelongsToSession,
  processaDepoisDeResponder,
  verifyInboundWebhookSignature,
  type InboundWebhookInput,
} from "@/lib/channels/inbound";
import { logger } from "@/lib/logger";

/** Seconds suggested to the provider in the 503 `Retry-After`. */
const REDELIVER_IN_SECONDS = 5;

/**
 * Schedules the work for AFTER the response leaves. Next's `after()` runs on the
 * server itself (`next start` / standalone on Docker), and the shutdown …
 */
function schedule(task: () => Promise<void>): void {
  after(async () => {
    try {
      await task();
    } catch (err) {
      logger.error("[webhook-canal] processamento depois da resposta lançou", {
        detail: err instanceof Error ? err.message.slice(0, 160) : "desconhecido",
      });
    }
  });
}

export async function processarEntradaDoCanal(
  admin: SupabaseClient,
  entrada: {
    sessao: InboundWebhookInput["session"];
    rawBody: string;
    headers: Headers;
    secret: string | null;
    requestId: string;
  },
): Promise<Response> {
  const { sessao: session, rawBody, secret, requestId } = entrada;
  const req = { headers: entrada.headers };
  // If the process dies halfway — exception, OOM, deploy at the wrong instant — the
  // payload stays recorded, which is exactly when someone will want to read it. …
  const archive = await abrirArquivoDoWebhook(admin, {
    organizationId: session.organization_id,
    channelSessionId: session.id,
    provider: session.provider,
    rawBody,
    headers: req.headers,
  });

  if (!verifyInboundWebhookSignature(session.provider, rawBody, req.headers, secret)) {
    await fecharArquivoDoWebhook(admin, archive, {
      status: "error",
      validSignature: false,
      erro: "bad_signature",
    });
    // AND LEAVES A TRACE IN THE LOG, which is where whoever operates looks first. `warn` and not
    // `error`:
    logger.warn("[webhook-canal] assinatura recusada", {
      organization_id: session.organization_id,
      channel_session_id: session.id,
      provider: session.provider,
      request_id: requestId,
    });
    return fail("unauthorized", "bad_signature", 401, { requestId });
  }

  if (
    !(await inboundPayloadBelongsToSession(admin, {
      session: session,
      rawBody,
      headers: req.headers,
      secret,
    }))
  ) {
    // GOOD signature, wrong account: `validSignature: true` on purpose.
    await fecharArquivoDoWebhook(admin, archive, {
      status: "error",
      validSignature: true,
      erro: "evento_de_outra_conta",
    });
    return ok({ status: "ignored", reason: "evento_de_outra_conta" }, { requestId });
  }

  // The provider counts as a failure the delivery that does not answer within a few seconds and
  // redelivers;
  if (processaDepoisDeResponder(session.provider, rawBody)) {
    const archiveId = archive;
    if (archiveId === null || !(await aceitarEntrada(admin, archiveId))) {
      // The row that opened and did not let itself be claimed closes as refused:
      await fecharArquivoDoWebhook(admin, archiveId, {
        status: "error",
        validSignature: true,
        erro: "nao_aceita_reentrega_pedida",
      });
      logger.warn("[webhook-canal] arquivo indisponível — pedindo a reentrega", {
        organization_id: session.organization_id,
        channel_session_id: session.id,
        request_id: requestId,
      });
      return fail("upstream_unavailable", "file unavailable — redeliver the event", 503, {
        requestId,
        headers: { "Retry-After": String(REDELIVER_IN_SECONDS) },
      });
    }
    schedule(async () => {
      await processarDepoisDaResposta(admin, { sessao: session, rawBody, arquivoId: archiveId, requestId });
    });
    return ok({ status: "accepted" }, { requestId });
  }

  try {
    const r = await handleInboundWebhook(admin, {
      session: session,
      rawBody,
      headers: req.headers,
      secret,
    });

    if (r.ok) {
      await fecharArquivoDoWebhook(admin, archive, {
        status: "processed",
        validSignature: true,
        // The seam's outcome goes along: it is what distinguishes "ingested" from
        // "ignored for lack of identity" when someone counts later.
        erro: typeof r.body.reason === "string" ? r.body.reason : null,
      });
      return ok(r.body, { requestId });
    }

    const status = r.code === "unauthorized" ? 401 : 400;
    await fecharArquivoDoWebhook(admin, archive, {
      status: "error",
      // `false` ONLY when the refusal was for signature. A well-signed payload
      // that the parser refused is not a secret problem, and marking it as if …
      validSignature: r.code === "unauthorized" ? false : null,
      erro: r.message,
    });
    return fail(r.code === "unauthorized" ? "unauthorized" : "invalid_request", r.message, status, {
      requestId,
    });
  } catch (err) {
    const detalhe = err instanceof Error ? err.message : "ingest_failed";
    await fecharArquivoDoWebhook(admin, archive, {
      status: "error",
      validSignature: null,
      erro: detalhe,
    });
    return fail("internal_error", detalhe, 500, { requestId });
  }
}
