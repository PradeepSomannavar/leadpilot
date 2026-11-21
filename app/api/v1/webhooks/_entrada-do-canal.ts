/** O que as DUAS entradas de canal fazem depois de saber de quem é o evento: */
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

/** Segundos sugeridos ao provedor no `Retry-After` do 503. */
const REENTREGA_EM_SEGUNDOS = 5;

/**
 * Agenda o trabalho para DEPOIS de a resposta sair. `after()` do Next roda no
 * servidor próprio (`next start` / standalone no Docker), e o encerramento …
 */
function agendar(tarefa: () => Promise<void>): void {
  after(async () => {
    try {
      await tarefa();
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
  const { sessao, rawBody, secret, requestId } = entrada;
  const req = { headers: entrada.headers };
  // Se o processo morrer no meio — exceção, OOM, deploy no instante errado — o
  // payload continua gravado, que é justamente quando alguém vai querer lê-lo. …
  const arquivo = await abrirArquivoDoWebhook(admin, {
    organizationId: sessao.organization_id,
    channelSessionId: sessao.id,
    provider: sessao.provider,
    rawBody,
    headers: req.headers,
  });

  if (!verifyInboundWebhookSignature(sessao.provider, rawBody, req.headers, secret)) {
    await fecharArquivoDoWebhook(admin, arquivo, {
      status: "error",
      validSignature: false,
      erro: "bad_signature",
    });
    // E DEIXA RASTRO NO LOG, que é onde quem opera olha primeiro. `warn` e não
    // `error`:
    logger.warn("[webhook-canal] assinatura recusada", {
      organization_id: sessao.organization_id,
      channel_session_id: sessao.id,
      provider: sessao.provider,
      request_id: requestId,
    });
    return fail("unauthorized", "bad_signature", 401, { requestId });
  }

  if (
    !(await inboundPayloadBelongsToSession(admin, {
      session: sessao,
      rawBody,
      headers: req.headers,
      secret,
    }))
  ) {
    // Assinatura BOA, conta errada: `validSignature: true` de propósito.
    await fecharArquivoDoWebhook(admin, arquivo, {
      status: "error",
      validSignature: true,
      erro: "evento_de_outra_conta",
    });
    return ok({ status: "ignored", reason: "evento_de_outra_conta" }, { requestId });
  }

  // O provedor dá por falha a entrega que não responde em poucos segundos e
  // reentrega;
  if (processaDepoisDeResponder(sessao.provider, rawBody)) {
    const arquivoId = arquivo;
    if (arquivoId === null || !(await aceitarEntrada(admin, arquivoId))) {
      // A linha que abriu e não se deixou marcar fecha como recusada:
      await fecharArquivoDoWebhook(admin, arquivoId, {
        status: "error",
        validSignature: true,
        erro: "nao_aceita_reentrega_pedida",
      });
      logger.warn("[webhook-canal] arquivo indisponível — pedindo a reentrega", {
        organization_id: sessao.organization_id,
        channel_session_id: sessao.id,
        request_id: requestId,
      });
      return fail("upstream_unavailable", "file unavailable — redeliver the event", 503, {
        requestId,
        headers: { "Retry-After": String(REENTREGA_EM_SEGUNDOS) },
      });
    }
    agendar(async () => {
      await processarDepoisDaResposta(admin, { sessao, rawBody, arquivoId, requestId });
    });
    return ok({ status: "accepted" }, { requestId });
  }

  try {
    const r = await handleInboundWebhook(admin, {
      session: sessao,
      rawBody,
      headers: req.headers,
      secret,
    });

    if (r.ok) {
      await fecharArquivoDoWebhook(admin, arquivo, {
        status: "processed",
        validSignature: true,
        // O desfecho do seam vai junto: é ele que distingue "ingerido" de
        // "ignorado por falta de identidade" quando alguém for contar depois.
        erro: typeof r.body.reason === "string" ? r.body.reason : null,
      });
      return ok(r.body, { requestId });
    }

    const status = r.code === "unauthorized" ? 401 : 400;
    await fecharArquivoDoWebhook(admin, arquivo, {
      status: "error",
      // `false` SÓ quando a recusa foi por assinatura. Um payload bem assinado
      // que o parser recusou não é problema de segredo, e marcá-lo como se …
      validSignature: r.code === "unauthorized" ? false : null,
      erro: r.message,
    });
    return fail(r.code === "unauthorized" ? "unauthorized" : "invalid_request", r.message, status, {
      requestId,
    });
  } catch (err) {
    const detalhe = err instanceof Error ? err.message : "ingest_failed";
    await fecharArquivoDoWebhook(admin, arquivo, {
      status: "error",
      validSignature: null,
      erro: detalhe,
    });
    return fail("internal_error", detalhe, 500, { requestId });
  }
}
