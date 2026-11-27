/** GET|POST /api/v1/webhooks/meta/[token] — webhook da WhatsApp Cloud API. */
import { randomUUID } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";

import { comIdDaRequisicao, fail } from "@/lib/api/wrappers";
import { appDaMeta } from "@/lib/channels/meta/app";
import { avisarStatusDoModelo, desfechoDoAviso } from "@/lib/channels/meta/aviso-do-modelo";
import { lerEnvelopeMeta } from "@/lib/channels/meta/envelope";
import {
  MOTIVO_DO_CONTRATO_VIOLADO,
  registrarRecusaDoWebhookMeta,
} from "@/lib/channels/meta/recusa-do-webhook";
import { parseMetaWebhook, verificationChallenge, verifyMetaSignature } from "@/lib/channels/meta/webhook";
import { statusUpdate } from "@/lib/channels/meta/status-update";
import {
  ingestMetaAppContactSync,
  ingestMetaEcho,
  ingestMetaInbound,
  ingestMetaReaction,
} from "@/lib/channels/meta/ingest";
import { metaSessionByWebhookToken } from "@/lib/channels/meta/session";
import {
  MOTIVO_CONTATO_ANONIMIZADO,
  MOTIVO_TITULAR_APAGADO,
  perguntarTitularesApagadosNoLote,
  type ApagadosNoLote,
} from "@/lib/channels/meta/titular-apagado";
import { logger } from "@/lib/logger";
import {
  emitirFalhaDeEntrega,
  telefoneDoEmbed,
  type EmbedDoContato,
} from "@/lib/messaging/falha-de-entrega";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

interface RouteCtx {
  params: Promise<{ token: string }>;
}

export async function GET(req: NextRequest, ctx: RouteCtx): Promise<NextResponse> {
  const { token } = await ctx.params;
  const session = await metaSessionByWebhookToken(token);
  if (!session) return comIdDaRequisicao(new NextResponse("not found", { status: 404 }), req);

  // From the DATABASE (platform_meta_app, migration 0257), with `.env` as the floor:
  const { verifyToken } = await appDaMeta();
  const challenge = verificationChallenge(req.nextUrl.searchParams, verifyToken ?? "");
  if (challenge === null) return comIdDaRequisicao(new NextResponse("forbidden", { status: 403 }), req);

  // Plain text, no wrapper — see the header.
  return comIdDaRequisicao(new NextResponse(challenge, {
    status: 200,
    headers: { "content-type": "text/plain" },
  }), req);
}

export async function POST(req: NextRequest, ctx: RouteCtx): Promise<NextResponse> {
  const requestId = randomUUID();
  const { token } = await ctx.params;

  const session = await metaSessionByWebhookToken(token);
  if (!session) return fail("not_found", "unknown webhook token", 404, { requestId });

  const rawBody = await req.text();
  // From the same place as the handshake: DATABASE first, `.env` as the floor (0257).
  const { appSecret } = await appDaMeta();
  if (!verifyMetaSignature(rawBody, req.headers.get("x-hub-signature-256"), appSecret ?? "")) {
    return fail("unauthorized", "invalid_signature", 401, { requestId });
  }

  // The admin is born BEFORE reading the contract because the refusal also writes:
  const admin = createAdminClient();

  // This used to be `JSON.parse(rawBody)` followed by an `as`: a cast, which checks
  // nothing at runtime.
  const leitura = lerEnvelopeMeta(rawBody);
  if (!leitura.ok) {
    if (leitura.motivo === "json_invalido") {
      return fail("invalid_request", "invalid_json", 400, { requestId });
    }
    const recusa = await registrarRecusaDoWebhookMeta(admin, {
      sessao: session,
      token,
      rawBody,
      headers: req.headers,
      campos: leitura.campos,
      requestId,
    });
    logger.error("[meta.webhook] payload fora do contrato do canal", {
      request_id: requestId,
      estagio: "conteudo",
      campos: leitura.campos,
      log_id: recusa.logId,
      arquivo: recusa.arquivo,
      aviso: recusa.aviso,
    });
    return NextResponse.json(
      {
        received: 0,
        accepted: false,
        outcomes: [`recusado:${MOTIVO_DO_CONTRATO_VIOLADO}`],
        reason: "payload_fora_do_contrato",
        // Same sentence as the dictionary: nothing new to translate, and the operational
        // detail goes in the machine fields below.
        detail: "payload outside the channel contract",
        campos: leitura.campos,
        // `error` = this delivery was just archived; `ja_arquivado` = Meta
        // redelivered the same delivery;
        arquivo:
          recusa.arquivo === "novo"
            ? "error"
            : recusa.arquivo === "ja_existia"
              ? "ja_arquivado"
              : "nao_arquivado",
      },
      { status: 200, headers: { "X-Request-Id": requestId } },
    );
  }

  const events = parseMetaWebhook(leitura.envelope);
  const now = new Date().toISOString();
  /**
   * The outcome of each ingestion. It exists because the previous version did
   * `await ingestMetaInbound(...)` and DISCARDED the return value:
   */
  const outcomes: string[] = [];
  /**
   * The question about erased data subjects is asked ONCE per batch, not per contact
   * (`perguntarTitularesApagadosNoLote`, migration 9321).
   */
  let erasedInBatch: ApagadosNoLote | null | undefined;
  /** How many agenda contacts were left out for LGPD — it goes to the log at the end. */
  let skippedForErasedSubject = 0;
  let skippedForAnonymizedContact = 0;

  for (const e of events) {
    // The event arrives stamped with the WABA; if it is not this session's, we ignore it.
    // Trusting `entry.id` to choose the org would be accepting the body as a source.
    if (session.wabaId && e.wabaId && e.wabaId !== session.wabaId) continue;

    if (e.kind === "inbound_message") {
      // The missing half: a contact message becomes an inbox row, moves the lead,
      // wakes the agent — and stamps `last_inbound_at`, which is what OPENS the window …
      const r = await ingestMetaInbound(admin, e, { organizationId: session.organizationId });
      outcomes.push(r.status);
      if (r.status === "failed" || r.status === "no_session") {
        // The 2xx stays (Meta would redeliver in a loop), but the failure does NOT stay silent:
        // it goes to the structured log and to the response body.
        console.error("[meta.ingest] inbound não ingerido", {
          status: r.status,
          reason: r.status === "failed" ? r.reason : undefined,
          external_id: e.externalId,
          phone_number_id: e.phoneNumberId,
        });
      }
      continue;
    }

    if (e.kind === "reaction") {
      // Reaction (#2797): a row LINKED to the target message, and with no stamp at all —
      // the stamp would open the 24h window, move the Inbox ordering and …
      const r = await ingestMetaReaction(admin, e, { organizationId: session.organizationId });
      outcomes.push(`reacao:${r.status}`);
      if (r.status === "failed" || r.status === "no_session") {
        logger.error("[meta.ingest] reação não ingerida", {
          request_id: requestId,
          status: r.status,
          reason: r.status === "failed" ? r.reason : undefined,
          external_id: e.externalId,
        });
      }
      continue;
    }

    if (e.kind === "outbound_echo") {
      // Coexistence: a reply given by the WhatsApp Business app. It enters the conversation
      // as human output and pauses the AI — see `ingestMetaEcho`.
      const r = await ingestMetaEcho(admin, e, { organizationId: session.organizationId });
      outcomes.push(`eco:${r.status}`);
      if (r.status === "failed" || r.status === "no_session") {
        logger.error("[meta.ingest] eco do app não ingerido", {
          request_id: requestId,
          status: r.status,
          reason: r.status === "failed" ? r.reason : undefined,
          external_id: e.externalId,
          phone_number_id: e.phoneNumberId,
        });
      }
      continue;
    }

    if (e.kind === "app_contact_sync") {
      // Coexistence: contact created/edited at the app's ADDRESS. It enters the CRM with
      // the mobile's name — no conversation, no message and without touching the AI, because …
      if (erasedInBatch === undefined) {
        const batch = await perguntarTitularesApagadosNoLote(
          admin,
          session.organizationId,
          events.filter((x) => x.kind === "app_contact_sync").map((x) => x.phone),
        );
        erasedInBatch = batch.erro ? null : batch.apagados;
        if (batch.erro) {
          logger.error("[meta.ingest] a pergunta do titular apagado no lote falhou", {
            request_id: requestId,
            erro: batch.erro,
            contatos_no_lote: events.filter((x) => x.kind === "app_contact_sync").length,
          });
        }
      }
      const r = await ingestMetaAppContactSync(
        admin,
        e,
        { organizationId: session.organizationId },
        erasedInBatch ?? undefined,
      );
      outcomes.push(`contato:${r.status}`);
      if (r.status === "ignored" && r.reason === MOTIVO_TITULAR_APAGADO) {
        skippedForErasedSubject += 1;
      }
      if (r.status === "ignored" && r.reason === MOTIVO_CONTATO_ANONIMIZADO) {
        skippedForAnonymizedContact += 1;
      }
      if (r.status === "failed" || r.status === "no_session") {
        logger.error("[meta.ingest] contato do app não sincronizado", {
          request_id: requestId,
          status: r.status,
          reason: r.status === "failed" ? r.reason : undefined,
          phone_number_id: e.phoneNumberId,
        });
      }
      continue;
    }

    if (e.kind === "template_status") {
      // The platform's review decides AFTER creation: without this update the
      // mirror stayed in PENDING until someone clicked Sync.
      const { data: espelhados, error: mirrorError } = await admin
        .from("meta_templates")
        .update({ status: e.event, rejected_reason: e.reason, updated_at: now })
        .eq("organization_id", session.organizationId)
        .eq("waba_id", e.wabaId)
        .eq("name", e.templateName)
        .eq("language", e.templateLanguage)
        .select("id");

      // The updated mirror is what the screen shows; nobody opens the templates
      // screen by chance.
      let outcome = "modelo_nao_atualizado";
      if (!mirrorError && (espelhados?.length ?? 0) > 0) {
        outcome = desfechoDoAviso(
          await avisarStatusDoModelo(
            admin,
            { organizationId: session.organizationId, channelSessionId: session.id },
            e,
          ),
        );
      }
      outcomes.push(outcome);
    } else if (e.status === "failed") {
      // The platform's refusal arrives AFTER the 200 (131047 outside the window,
      // 131026 unregistered number, 132015 paused template).
      const { data: row } = await admin
        .from("messages")
        .update(statusUpdate(e, now))
        .eq("organization_id", session.organizationId)
        .eq("external_id", e.externalId)
        .neq("status", "failed")
        .select(
          "id, conversation_id, contact_id, sent_via, error_code, error_message, contacts:contact_id(phone_number)",
        )
        .maybeSingle();
      if (row) {
        const failure = row as {
          id: string;
          conversation_id: string | null;
          contact_id: string | null;
          sent_via: string | null;
          error_code: string | null;
          error_message: string | null;
          // FK of N to 1: PostgREST returns an OBJECT at runtime,
          // although the generated typing says list. `telefoneDoEmbed` accepts both.
          contacts: EmbedDoContato;
        };
        await emitirFalhaDeEntrega(admin, {
          organizationId: session.organizationId,
          source: "meta-status-webhook",
          requestId,
          falha: {
            message_id: failure.id,
            conversation_id: failure.conversation_id,
            contact_id: failure.contact_id,
            contact: telefoneDoEmbed(failure.contacts),
            sent_via: failure.sent_via,
            erro: { codigo: failure.error_code ?? "", titulo: failure.error_message },
          },
        });
      }
    } else {
      // The whole event becomes columns, not only `status`: when Meta ACCEPTS the
      // template and rejects the delivery later, the reason only exists here.
      const { data: carimbos } = await admin
        .from("messages")
        .select("delivered_at")
        .eq("organization_id", session.organizationId)
        .eq("external_id", e.externalId)
        .maybeSingle();
      await admin
        .from("messages")
        .update(statusUpdate(e, now, carimbos ?? {}))
        .eq("organization_id", session.organizationId)
        .eq("external_id", e.externalId);
    }
  }

  // What was left out for LGPD must NOT vanish silently: the route replies 200
  // and `outcomes` only says `contato:ignored`.
  if (skippedForErasedSubject > 0 || skippedForAnonymizedContact > 0) {
    logger.info("[meta.ingest] contatos da agenda não sincronizados por LGPD", {
      request_id: requestId,
      organization_id: session.organizationId,
      pulados_por_titular_apagado: skippedForErasedSubject,
      pulados_por_contato_anonimizado: skippedForAnonymizedContact,
    });
  }

  // 200 ALWAYS when the signature checks out, including for an event that does not
  // interest us:
  return comIdDaRequisicao(NextResponse.json(
    { received: events.length, outcomes: outcomes },
    { status: 200 },
  ), requestId);
}
