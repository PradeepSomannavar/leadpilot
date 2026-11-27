/**
 * POST /api/v1/webhooks/cobranca/[provedor] — the payment provider's notification
 * (reseller billing spec §7c, §2.4).
 */
import { randomUUID } from "node:crypto";

import type { SupabaseClient } from "@supabase/supabase-js";
import type { NextRequest } from "next/server";

import { checkRateLimit } from "@/lib/ai/dispatcher/rate-limit";
import { fail, ok } from "@/lib/api/wrappers";
import { segredoDoWebhook } from "@/lib/cobranca/configuracao";
import { ipDoCliente } from "@/lib/http/ip-do-cliente";
import { adaptador } from "@/lib/cobranca/provedores";
import type { SinalDoWebhook } from "@/lib/cobranca/provedores/contrato";
import { PROVEDORES_DE_COBRANCA, type ProvedorDeCobranca } from "@/lib/cobranca/vocabulario";
import { moduloLigado } from "@/lib/instalacao/modulos";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

const BODY_LIMIT = 1_048_576;
const REFUSALS_PER_MINUTE = 120;
/** VALID Asaas notifications from a customer that does not exist here, per IP: the ceiling for a leaked token. */
const UNKNOWN_PER_MINUTE = 120;

type Route = { params: Promise<{ provedor: string }> };

export async function POST(req: NextRequest, { params }: Route) {
  const requestId = randomUUID();
  const notFound = () => fail("not_found", "Not found", 404, { requestId });
  const { provedor: bruto } = await params;
  const provider = PROVEDORES_DE_COBRANCA.find((p) => p === bruto);
  if (!provider) return notFound();
  const admin = createAdminClient();
  if (!(await moduloLigado(admin, "cobranca"))) return notFound();
  const secret = await segredoDoWebhook(provider);
  if (!secret) return notFound();
  // Only Stripe SIGNS (the header is a signature, not a credential). Asaas sends the
  // static token in `asaas-access-token` — the whole credential, which is never …
  const signature = provider === "stripe" ? req.headers.get("stripe-signature") : null;

  if (Number(req.headers.get("content-length") ?? "0") > BODY_LIMIT) {
    return fail("payload_too_large", "Notification too large.", 413, { requestId });
  }
  const body = await req.text();
  if (Buffer.byteLength(body, "utf8") > BODY_LIMIT) {
    return fail("payload_too_large", "Notification too large.", 413, { requestId });
  }

  const signal = adaptador(provider).verificarWebhook(body, req.headers, secret, new Date());
  if (!signal) {
    // Only REFUSALS count toward the limit: a valid notification never gets a 429, because it is what
    // reactivates whoever paid. The bucket is the IP (forging only changes buckets);
    const bucket = ipDoCliente(req.headers) ?? "sem-proxy";
    const rate = await checkRateLimit(`cobranca-webhook-recusado:${bucket}`, REFUSALS_PER_MINUTE, 60);
    if (!rate.allowed) {
      return fail("rate_limited", "Too many refused notifications in a row.", 429, { requestId, headers: { "Retry-After": "60" } });
    }
    const motivo = motivoDaRecusa(body);
    logger.warn("cobranca.webhook_recusado", { provedor: provider, motivo });
    // A security refusal leaves a trace the owner SEES: the Overview counts these
    // rows (Task 38).
    await admin.from("webhook_events_log").insert({
      organization_id: null,
      provider: provider,
      raw_body: "{}",
      headers: null,
      signature_header: null,
      valid_signature: false,
      external_id: null,
      status: "error",
      error_message: motivo,
    });
    return fail("unauthorized", "Invalid signature.", 401, { requestId });
  }

  const now = new Date().toISOString();
  // The route already recorded the pointer when the read returned an ERROR and when it
  // did not find the company.
  let owner: { organization_id: string } | null = null;
  let ownerError: { code?: string } | null = null;
  if (signal.clienteRef) {
    try {
      const leitura = await admin
        .from("cobranca_assinaturas")
        .select("organization_id")
        .eq("provedor", provider)
        .eq("provedor_cliente_id", signal.clienteRef)
        .maybeSingle();
      owner = leitura.data as { organization_id: string } | null;
      ownerError = leitura.error;
    } catch (error) {
      // Only the TYPE of the failure goes to the log — never the URL, body or credential.
      ownerError = { code: "leitura_excecao" };
      logger.error("cobranca.leitura_da_empresa_falhou", {
        provedor: provider,
        motivo: error instanceof Error ? error.name : "desconhecido",
      });
    }
  }
  const org = owner?.organization_id ?? null;
  if (!org && provider === "asaas") {
    // Asaas's token is static: leaked, it signs notifications for customers that do not
    // exist, and each one would become a new row.
    const rate = await checkRateLimit(`cobranca-webhook-desconhecido:${provider}`, UNKNOWN_PER_MINUTE, 60);
    if (!rate.allowed) return ok({ ignorado: "limite_de_desconhecidos" }, { requestId });
  }
  if (ownerError) {
    // Without the row, this 500 would leave no trace. It stays `received`, and not `error`:
    logger.error("cobranca.empresa_nao_identificada", { provedor: provider, codigo: ownerError.code ?? null });
    await recordPointer(admin, provider, signal, signature, "falha_ao_identificar_empresa");
    return fail("internal_error", "Couldn't identify the company.", 500, { requestId });
  }

  const row = await recordPointer(admin, provider, signal, signature);
  if (row === "erro") return fail("internal_error", "Couldn't record the notification.", 500, { requestId });
  if (row.status === "processed") return ok({ duplicado: true }, { requestId });
  if (!org) {
    await admin
      .from("webhook_events_log")
      .update({ status: "error", error_message: "cliente_desconhecido", processed_at: now })
      .eq("id", row.id)
      .is("organization_id", null);
    return ok({ ignorado: "cliente_desconhecido" }, { requestId });
  }

  const { error: signalError } = await admin.rpc("emit_event", {
    p_event_type: "cobranca.sinal",
    p_entity_kind: "organization",
    p_entity_id: org,
    p_payload: { provedor: provider, evento_id: signal.eventoId, tipo: signal.tipo },
    p_metadata: { origem: "webhook_cobranca" },
    p_organization_id: org,
  });
  if (signalError) {
    logger.error("cobranca.sinal_nao_emitido", { organization_id: org, provedor: provider, codigo: signalError.code ?? null });
    return fail("unavailable", "Try again in a moment.", 503, { requestId });
  }
  await admin
    .from("webhook_events_log")
    .update({ status: "processed", processed_at: now, error_message: null })
    .eq("id", row.id)
    .is("organization_id", null);
  return ok({ recebido: true }, { requestId });
}

/**
 * The reason the refusal row may state, from a closed vocabulary: the refused body
 * is not stored (§2.4), so this is all that is left of it for diagnosis.
 */
function motivoDaRecusa(body: string): "corpo_vazio" | "corpo_malformado" | "assinatura_invalida" {
  if (body.trim() === "") return "corpo_vazio";
  try {
    JSON.parse(body);
  } catch {
    return "corpo_malformado";
  }
  return "assinatura_invalida";
}

/** Records the pointer, or returns the row that already existed (the 23505 of the billing index). */
async function recordPointer(
  admin: SupabaseClient,
  provider: ProvedorDeCobranca,
  signal: SinalDoWebhook,
  signature: string | null,
  failure?: string,
): Promise<{ id: string; status: string } | "erro"> {
  const { data, error } = await admin
    .from("webhook_events_log")
    .insert({
      organization_id: null,
      provider: provider,
      raw_body: JSON.stringify({ id: signal.eventoId, type: signal.tipo }),
      headers: null,
      signature_header: signature,
      valid_signature: true,
      external_id: signal.eventoId,
      event_type: signal.tipo,
      status: "received",
      ...(failure ? { error_message: failure } : {}),
    })
    .select("id, status")
    .single();
  if (!error && data) return data as { id: string; status: string };
  if (error?.code !== "23505") {
    logger.error("cobranca.ponteiro_nao_gravado", { provedor: provider, codigo: error?.code ?? null });
    return "erro";
  }
  const { data: existing, error: readError } = await admin
    .from("webhook_events_log")
    .select("id, status")
    .eq("provider", provider)
    .eq("external_id", signal.eventoId)
    .is("organization_id", null)
    .maybeSingle();
  if (readError || !existing) return "erro";
  return existing as { id: string; status: string };
}
