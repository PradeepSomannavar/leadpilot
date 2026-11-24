/** POST /api/v1/webhooks/waha — global webhook receiver (no path token). */
import { randomUUID } from "node:crypto";
import type { NextRequest, NextResponse } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { ARCHIVED_AT, queryTolerantToMissingArchived } from "@/lib/channels/archived";
import { chegouPelaBorda } from "@/lib/http/ip-do-cliente";
import { carregarComportamentoDaInstalacao } from "@/lib/instalacao/comportamento-servidor";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";
import { conferirContratoWaha, lerRoteamentoWaha } from "@/lib/waha/envelope";
import { processarEventoWaha, REENTREGA_EM_SEGUNDOS } from "@/lib/waha/desfecho-do-webhook";
import { esquecerSessaoDoWebhook, sessaoDoWebhook } from "@/lib/waha/sessao-do-webhook";
import { authenticateWahaWebhook } from "@/lib/waha/webhook-auth";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(req: NextRequest): Promise<NextResponse> {
  const requestId = randomUUID();

  // Before reading the body and touching the database: see this file's header.
  if (chegouPelaBorda(req.headers)) {
    // `warn` and without a body: the trace serves whoever configured WAHA through a
    // public address and saw ingestion stop — the right route is the per-token one.
    logger.warn("[waha.webhook] rota global recusou requisição vinda da borda", {
      request_id: requestId,
    });
    return fail("not_found", "not found", 404, { requestId });
  }

  const rawBody = await req.text();
  // This used to be `JSON.parse(rawBody) as WahaEnvelope`: a cast, which checks nothing
  // at runtime.
  const routing = lerRoteamentoWaha(rawBody);
  if (!routing.ok) {
    if (routing.motivo === "json_invalido") {
      return fail("invalid_request", "invalid_json", 400, { requestId });
    }
    // `error`, and here that is right: a request coming from the public edge already
    // left with 404 at the top of this function, so whoever gets here is WAHA through …
    logger.error("[waha.webhook] payload fora do contrato do canal", {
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
  // 1 guarantees — session and id —, and nothing more.
  const roteado = routing.envelope;

  const sessionName = roteado.session;
  if (!sessionName) {
    return fail("invalid_request", "missing session field", 400, { requestId });
  }

  const admin = createAdminClient();

  // An ARCHIVED channel does not ingest — same reason as the per-tenant route: the session
  // was already removed from the transport, and what still arrives is an event in flight.
  const base = () =>
    admin
      .from("channel_sessions")
      .select(
        "id, organization_id, waha_session_name, webhook_secret_encrypted, status, is_warmup_complete, warmup_started_at",
      )
      .eq("waha_session_name", sessionName);
  // 30 s memory per process: connection + decrypted secret. See
  // lib/waha/sessao-do-webhook.ts — it used to be 2 database calls per event.
  const sessionCacheKey = `nome:${sessionName}`;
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
    // Session not registered in our DB yet — accept and ignore. Common when the
    // session was started from the dashboard before our row existed, and that is why …
    return ok(
      { accepted: false, reason: "session_not_registered", session: sessionName },
      { requestId },
    );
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
    webhook_path_token: null,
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
