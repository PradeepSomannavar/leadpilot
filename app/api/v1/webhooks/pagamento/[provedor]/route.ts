/**
 * POST /api/v1/webhooks/pagamento/[provedor] — the END CUSTOMER's "paid" notification
 * (issue #3509, step 1).
 */
import { randomUUID } from "node:crypto";

import type { NextRequest } from "next/server";
import { z } from "zod";

import { checkRateLimit } from "@/lib/ai/dispatcher/rate-limit";
import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { clientIpFromHeaders } from "@/lib/http/ip-do-cliente";
import { isModuleEnabled } from "@/lib/instalacao/modulos";
import { logger } from "@/lib/logger";
import {
  PARAMETRO_DO_RECEBIMENTO_NA_URL,
  PARAMETRO_DO_TOKEN_NA_URL,
  verificarOrigem,
} from "@/lib/pagamentos/assinatura";
import { confirmarPagamento, lerRecebimentoDoAviso } from "@/lib/pagamentos/confirmar";
import {
  EVENTOS_QUE_ENCERRAM,
  EVENTOS_QUE_PAGAM,
  LIMITE_DO_CORPO,
  TAMANHO_MAXIMO_DO_ID_EXTERNO,
  ehProvedorDeRecebimento,
} from "@/lib/pagamentos/vocabulario";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

/** Refusals per minute per IP. A VALID notification never enters this bucket. */
const REFUSALS_PER_MINUTE = 120;

/** The notification's shape, TOLERANT and minimal. */
const notificationSchema = z
  .object({
    // Real shape measured on InfinitePay on 2026-10-31 (a R$ 1.00 Pix notification):
    event_type: z.string().min(1).max(64).optional(),
    invoice_slug: z.string().min(1).max(256).optional(),
    transaction_nsu: z.string().min(1).max(256).optional(),
    order_nsu: z.string().min(1).max(256).optional(),
    invoice_type: z.string().min(1).max(64).optional(),
    capture_method: z.string().min(1).max(32).optional(),
    // The `paid` of the link created by the PANEL arrives WITHOUT `event_type` and WITHOUT
    // `invoice_type`, but with these two (measured on 2026-10-31).
    paid_amount: z.number().optional(),
    // The charge amount in cents (100 = R$ 1.00, measured on 31/10), on every
    // notification. It is what gets compared with the recorded one.
    amount: z.number().optional(),
    receipt_url: z.string().max(512).optional(),
    // Generic shape that other providers use (and the one that already existed here).
    id: z.string().min(1).max(256).optional(),
    event: z.string().min(1).max(64).optional(),
    type: z.string().min(1).max(64).optional(),
    status: z.string().min(1).max(64).optional(),
    data: z.object({ id: z.string().min(1).max(256).optional() }).loose().optional(),
  })
  .loose();

interface Contexto {
  params: Promise<{ provedor: string }>;
}

export async function POST(req: NextRequest, ctx: Contexto) {
  const requestId = randomUUID();
  const { provedor: bruto } = await ctx.params;
  if (!ehProvedorDeRecebimento(bruto)) {
    return fail("not_found", "Not found", 404, { requestId });
  }
  const provider = bruto;

  const admin = createAdminClient();
  if (!(await isModuleEnabled(admin, "link_de_pagamento"))) {
    return fail("not_found", "Not found", 404, { requestId });
  }

  if (Number(req.headers.get("content-length") ?? "0") > LIMITE_DO_CORPO) {
    return fail("payload_too_large", "Notification too large.", 413, { requestId });
  }
  const body = await req.text();
  if (Buffer.byteLength(body, "utf8") > LIMITE_DO_CORPO) {
    return fail("payload_too_large", "Notification too large.", 413, { requestId });
  }

  // Read by NAME: the provider returns the parameters in an order that changes.
  const receiptId = req.nextUrl.searchParams.get(PARAMETRO_DO_RECEBIMENTO_NA_URL);
  const read = z.string().uuid().safeParse(receiptId).success
    ? await lerRecebimentoDoAviso(admin, provider, receiptId!)
    : ({ ok: true, recebimento: null } as const);
  if (!read.ok) {
    // 500 and the provider redelivers: the database did not answer, nothing was decided.
    return fail("internal_error", "Couldn't read the payment.", 500, { requestId });
  }
  const verdict = read.recebimento
    ? verificarOrigem(req.headers, req.nextUrl.searchParams.get(PARAMETRO_DO_TOKEN_NA_URL), read.recebimento.aviso_token_hash)
    : ({ ok: false, motivo: "token_invalido" } as const);
  if (!verdict.ok || !read.recebimento) {
    // The bucket is the IP of whoever did NOT authenticate. With no proxy in front, it is a single
    // bucket — and only refusals divide it, so it does not really block anyone.
    const bucket = clientIpFromHeaders(req.headers) ?? "sem-proxy";
    const rate = await checkRateLimit(`pagamento-webhook-recusado:${bucket}`, REFUSALS_PER_MINUTE, 60);
    if (!rate.allowed) {
      return fail("rate_limited", "Too many refused notifications in a row.", 429, {
        requestId,
        headers: { "Retry-After": "60" },
      });
    }
    // Neither body, nor URL, nor header in the log: the URL carries the secret. The reason
    // is everything the owner needs.
    logger.warn("[pagamentos.webhook] aviso recusado", {
      provedor: provider,
      motivo: verdict.ok ? "token_invalido" : verdict.motivo,
    });
    return fail("unauthorized", "Notification not recognized.", 401, { requestId });
  }
  const receipt = read.recebimento;

  let json: unknown;
  try {
    json = JSON.parse(body);
  } catch {
    // Origin checked and it is not JSON: refusing is the safe reading.
    return fail("validation_failed", "Invalid announcement.", 400, { requestId });
  }
  const notification = notificationSchema.safeParse(json);
  if (!notification.success) {
    return fail("validation_failed", "Invalid announcement.", 400, { requestId });
  }

  const event = eventFromNotification(notification.data);
  if (event === "paid" && declaredEvent(notification.data) === "") {
    // The link created by the PANEL sends `paid` without saying it is `paid`. Recording
    // this is what separates "we accepted it" from "we guessed without telling anyone".
    logger.info("[pagamentos.webhook] evento inferido pela forma do corpo", {
      provedor: provider,
      inferido: "paid",
      marcadores: notification.data.transaction_nsu ? "transaction_nsu" : "receipt_url",
    });
  }
/** The payment id AT THE PROVIDER is the `invoice_slug` — and that is MEASUREMENT: */
  const providerId = (
    notification.data.invoice_slug ??
    notification.data.transaction_nsu ??
    notification.data.data?.id ??
    notification.data.id ??
    ""
  ).trim();

  if (event === "" || !(EVENTOS_QUE_PAGAM as readonly string[]).includes(event)) {
    // It includes the closing events: chargeback and cancellation are the next
    // slice, and "not implemented" must be IGNORED, never become `paga`.
    const closing = (EVENTOS_QUE_ENCERRAM as readonly string[]).includes(event);
    logger.info("[pagamentos.webhook] evento sem efeito neste degrau", {
      provedor: provider,
      evento: event === "" ? "ausente" : event,
      encerramento: closing,
    });
    return ok({ ignorado: true, evento: event === "" ? null : event }, { requestId });
  }
  if (providerId === "" || providerId.length > TAMANHO_MAXIMO_DO_ID_EXTERNO) {
    return fail("validation_failed", "Notification without the payment identifier.", 400, { requestId });
  }

  const announcedAmount = notification.data.amount ?? notification.data.paid_amount;
  const r = await confirmarPagamento(admin, {
    recebimento: receipt,
    idNoProvedor: providerId,
    valorAvisadoCents: typeof announcedAmount === "number" && Number.isInteger(announcedAmount) ? announcedAmount : null,
    quando: new Date(),
  });
  if (!r.ok) {
    // 500 and the provider redelivers. Nothing was marked (or it was marked and the
    // redelivery is harmless, thanks to compare-and-set).
    return fail("internal_error", r.message, r.status, { requestId });
  }
  if (r.efeito === "valor_divergente" || r.efeito === "id_ja_usado") {
    // 200: the redelivery brings the same body and would give the same verdict. The confirmation
    // log says which receipt it is, so the human can check it against the statement.
    return ok({ ignorado: r.efeito }, { requestId });
  }
  if (r.efeito === "duplicado") {
    // Redelivery of the SAME event: 200 with no effect. 409 would make the provider insist.
    return ok({ duplicado: true, status: r.status }, { requestId });
  }

  // Only whoever won the compare-and-set gets here: one row per payment.
  await audit({
    action: "pagamento.confirmado",
    actorUserId: null,
    organizationId: r.recebimento.organization_id,
    resourceType: "pagamento_recebimento",
    resourceId: r.recebimento.id,
    requestId,
    metadata: {
      actor_type: "webhook_source",
      provedor: provider,
      valor_cents: r.recebimento.valor_cents,
      moeda: r.recebimento.moeda,
      lead_id: r.recebimento.lead_id,
      negocio: r.movido.moveu ? "movido" : r.movido.motivo,
    },
  });

  logger.info("[pagamentos.webhook] pagamento confirmado", {
    provedor: provider,
    organization_id: r.recebimento.organization_id,
    moveu: r.movido.moveu,
    ...(r.movido.moveu ? {} : { motivo_do_nao_movimento: r.movido.motivo }),
  });
  return ok(
    {
      recebido: true,
      status: "paga",
      negocio: r.movido.moveu ? "movido" : r.movido.motivo,
    },
    { requestId },
  );
}

function normalizeEvent(event: string): string {
  return event.trim().toLowerCase();
}

/** The event as the provider DECLARED it in the body ("" when it declared none). */
function declaredEvent(data: {
  event_type?: string;
  event?: string;
  type?: string;
  status?: string;
}): string {
  return normalizeEvent(data.event_type ?? data.event ?? data.type ?? data.status ?? "");
}

/** The notification's event, with the inference for the link created by the PANEL. */
function eventFromNotification(data: {
  event_type?: string;
  event?: string;
  type?: string;
  status?: string;
  transaction_nsu?: string;
  receipt_url?: string;
}): string {
  const declared = declaredEvent(data);
  if (declared !== "") return declared;
  if (data.transaction_nsu || data.receipt_url) return "paid";
  return "";
}
