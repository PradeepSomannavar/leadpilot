/** POST /api/v1/webhooks/waha/[token] */
import { randomUUID } from "node:crypto";
import type { NextRequest, NextResponse } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { ARCHIVED_AT, queryTolerantToMissingArchived } from "@/lib/channels/archived";
import { carregarComportamentoDaInstalacao } from "@/lib/instalacao/comportamento-servidor";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";
import { conferirContratoWaha, lerRoteamentoWahaPorToken } from "@/lib/waha/envelope";
import { processarEventoWaha, REENTREGA_EM_SEGUNDOS } from "@/lib/waha/desfecho-do-webhook";
import { esquecerSessaoDoWebhook, sessaoDoWebhook } from "@/lib/waha/sessao-do-webhook";
import { authenticateWahaWebhook } from "@/lib/waha/webhook-auth";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

interface RouteCtx {
  params: Promise<{ token: string }>;
}

export async function POST(req: NextRequest, ctx: RouteCtx): Promise<NextResponse> {
  const requestId = randomUUID();
  const { token } = await ctx.params;

  if (!token || token.length < 8) {
    return fail("not_found", "unknown webhook token", 404, { requestId });
  }

  const rawBody = await req.text();
  // This used to be `JSON.parse(rawBody) as WahaEnvelope`: a cast, which checks nothing
  // at runtime.
  const routing = lerRoteamentoWahaPorToken(rawBody);
  if (!routing.ok) {
    if (routing.motivo === "json_invalido") {
      return fail("invalid_request", "invalid_json", 400, { requestId });
    }
    // `warn`, not `error`: this refusal happens BEFORE the signature gate, and
    // this route is public on purpose (`Caddyfile`), so anyone who …
    logger.warn("[waha.webhook] payload fora do contrato do canal", {
      request_id: requestId,
      estagio: "roteamento",
      campos: routing.campos,
    });
    return fail("validation_failed", "payload outside the channel contract", 400, {
      requestId,
      details: { campos: routing.campos },
    });
  }
  // Deliberate name: this is still NOT the checked envelope. It is what stage
  // 1 guarantees — event and id —, and nothing more.
  const roteado = routing.envelope;

  const admin = createAdminClient();

  // An ARCHIVED channel does not ingest: the user asked for it to be deleted and the session
  // was already removed from WAHA.
  const base = () =>
    admin
      .from("channel_sessions")
      .select(
        "id, organization_id, waha_session_name, webhook_secret_encrypted, status, is_warmup_complete, warmup_started_at",
      )
      .eq("webhook_path_token", token);
  // 30 s memory per process: connection + decrypted secret. See
  // lib/waha/sessao-do-webhook.ts — it used to be 2 database calls per event.
  const sessionCacheKey = `token:${token}`;
  const cached = await sessaoDoWebhook(
    sessionCacheKey,
    () =>
      queryTolerantToMissingArchived(
        () => base().is(ARCHIVED_AT, null).maybeSingle(),
        () => base().maybeSingle(),
      ),
    async (ciphertext) => {
      // An RPC error THROWS (a passing failure, not cached); `null` is "no credential".
      const dec = await admin.rpc("fn_decrypt_oauth", { ciphertext });
      if (dec.error) throw new Error(dec.error.message);
      return typeof dec.data === "string" ? dec.data : null;
    },
  );

  if (!cached.ok) {
    return fail("internal_error", cached.erro, 500, { requestId });
  }
  const session = cached.valor?.session ?? null;
  if (!session) {
    return fail("not_found", "unknown webhook token", 404, { requestId });
  }

  // Fail-closed authentication — rules and the why in lib/waha/webhook-auth.ts.
  const sigHeader = req.headers.get("x-webhook-hmac") ?? req.headers.get("X-Webhook-Hmac");
  const sessionSecret = cached.valor?.segredo ?? null;

  // The gate reads the signature requirement from the process MEMORY,
  // synchronously.
  await carregarComportamentoDaInstalacao();
  const auth = authenticateWahaWebhook({ rawBody, signatureHeader: sigHeader, sessionSecret });
  if (!auth.ok) {
    // The secret may have been rotated: the next event rereads it from the database.
    esquecerSessaoDoWebhook(sessionCacheKey);
    await audit({
      action: "webhook.hmac_invalid",
      organizationId: session.organization_id,
      metadata: {
        provider: "waha",
        session: session.waha_session_name,
        event: roteado.event,
        reason: auth.reason,
        had_signature: Boolean(sigHeader),
      },
    });
    return fail("unauthenticated", auth.reason, 401, { requestId });
  }
  const validSignature = auth.signatureVerified;

  const eventType = roteado.event ?? "unknown";
  const externalId = roteado.payload?.id ?? null;

  const headersJson: Record<string, string> = {};
  req.headers.forEach((value, key) => {
    if (key.toLowerCase().startsWith("authorization")) return;
    if (key.toLowerCase() === "cookie") return;
    headersJson[key] = value;
  });
  // Stage 2: the rest of the contract. Checked BEFORE the INSERT so the row is
  // born with the outcome — the raw body is archived in both cases.
  const contrato = conferirContratoWaha(roteado);

  const { data: archiveRow } = await admin.from("webhook_events_log").insert({
    organization_id: session.organization_id,
    channel_session_id: session.id,
    provider: "waha",
    webhook_path_token: token,
    http_method: "POST",
    headers: headersJson,
    raw_body: rawBody,
    payload_parsed: roteado as unknown as Record<string, unknown>,
    signature_header: sigHeader ?? null,
    valid_signature: validSignature,
    event_type: eventType,
    external_id: externalId,
    status: contrato.ok ? "received" : "error",
    // Only the field NAMES: the refused value is customer data.
    error_message: contrato.ok ? null : `${contrato.motivo}: ${contrato.campos.join(", ")}`,
    attempts: 0,
  }).select("id").maybeSingle();

  if (!contrato.ok) {
    logger.error("[waha.webhook] payload fora do contrato do canal", {
      request_id: requestId,
      estagio: "conteudo",
      campos: contrato.campos,
    });
    return fail("validation_failed", "payload outside the channel contract", 400, {
      requestId,
      details: { campos: contrato.campos },
    });
  }

  // A TRANSIENT database failure must not become 200: WAHA would strike the event
  // believing it delivered, and the customer's message would vanish (measured:
  const outcome = await processarEventoWaha(
    admin,
    session,
    contrato.envelope,
    requestId,
    (archiveRow as { id?: string } | null)?.id ?? null,
  );
  if (outcome === "tentar_de_novo") {
    return fail("upstream_unavailable", "database unavailable — redeliver the event", 503, {
      requestId,
      headers: { "Retry-After": String(REENTREGA_EM_SEGUNDOS) },
    });
  }

  return ok({ accepted: true }, { requestId });
}
