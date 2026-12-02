import { ingestSocialInbound, socialPayloadBelongsToSession } from "./social/ingest";
import { CHANNEL_PROVIDER_SOCIAL } from "./capabilities";
import type { SupabaseClient } from "@supabase/supabase-js";

import { logger } from "@/lib/logger";

import { ingestTelegramInbound } from "./bot/ingest";
import { TELEGRAM_SECRET_HEADER, verifyTelegramSecretToken } from "./bot/webhook";
import {
  CANAIS_QUE_RESPONDEM_ANTES,
  CHANNEL_PROVIDER_DATAFY,
  CHANNEL_PROVIDER_TELEGRAM,
  CHANNEL_PROVIDER_ZERNIO,
} from "./capabilities";
import { canalGraphParceiroLigado } from "./graph-parceiro/credentials";
import { graphPartnerRefsDaSessao } from "./graph-parceiro/session";
import {
  HEADER_ASSINATURA,
  HEADER_TIMESTAMP,
  verifyGraphPartnerSignature,
} from "./graph-parceiro/webhook";
import { sincronizarSaudeDaConexao } from "./health";
import { lerEnvelopeMeta } from "./meta/envelope";
import { avisarStatusDoModelo, desfechoDoAviso } from "./meta/aviso-do-modelo";
import { ingestMetaAppContactSync, ingestMetaEcho, ingestMetaInbound } from "./meta/ingest";
import {
  MOTIVO_CONTATO_ANONIMIZADO,
  MOTIVO_TITULAR_APAGADO,
  perguntarTitularesApagadosNoLote,
  type ApagadosNoLote,
} from "./meta/titular-apagado";
import { parseMetaWebhook } from "./meta/webhook";
import { samePhone } from "./phone-variants";
import {
  atualizarEspelhoDoTemplate,
  avisoDoEvento,
  registrarAviso,
  saudeDoEvento,
} from "./zernio/avisos";
import { aplicarEdicaoZernio, ingestZernioInbound } from "./zernio/ingest";
import { lerEnvelopeZernio } from "./zernio/envelope";
import {
  parseZernioEdicao,
  parseZernioInbound,
  verifyZernioSignature,
  type ZernioInboundMessage,
} from "./zernio/webhook";
import type { ChannelProvider } from "./types";

const MIN_SECRET_LEN = 16;

export interface InboundWebhookInput {
  session: {
    id: string;
    organization_id: string;
    provider: string;
    display_name?: string | null;
    phone_number?: string | null;
  };
  rawBody: string;
  headers: Headers;
  secret: string | null;
}

export type InboundWebhookOutcome =
  | { ok: true; body: Record<string, unknown> }
  | {
      ok: false;
      code: "unauthorized" | "provider_mismatch" | "invalid_json" | "contrato_violado";
      message: string;
    };

export function acceptsInboundWebhook(provider: string): boolean {
  if (provider === CHANNEL_PROVIDER_DATAFY) return canalGraphParceiroLigado();
  return (
    provider === CHANNEL_PROVIDER_ZERNIO ||
    provider === CHANNEL_PROVIDER_SOCIAL ||
    provider === CHANNEL_PROVIDER_TELEGRAM
  );
}

/** Authenticate before archiving raw payloads. The handler repeats this guard for non-HTTP callers. */
export function verifyInboundWebhookSignature(provider: string, raw: string, headers: Headers, secret: string | null): boolean {
  if (!acceptsInboundWebhook(provider) || !secret || secret.length < MIN_SECRET_LEN) return false;
  if (provider === CHANNEL_PROVIDER_DATAFY) {
    return verifyGraphPartnerSignature(raw, headers.get(HEADER_ASSINATURA), headers.get(HEADER_TIMESTAMP), secret);
  }
  if (provider === CHANNEL_PROVIDER_TELEGRAM) {
    return verifyTelegramSecretToken(headers.get(TELEGRAM_SECRET_HEADER), secret);
  }
  return verifyZernioSignature(raw, headers.get("x-zernio-signature"), secret);
}

export async function inboundPayloadBelongsToSession(admin: SupabaseClient, input: InboundWebhookInput): Promise<boolean> {
  if (input.session.provider === CHANNEL_PROVIDER_SOCIAL) {
    return socialPayloadBelongsToSession(admin, input.session.organization_id, input.session.id, input.rawBody);
  }
  if (input.session.provider === CHANNEL_PROVIDER_ZERNIO) {
    const { evento: eventLocal, conta: accountOfEvent } = headerOfEventZernio(input.rawBody);
    if (accountOfEvent === null) return !EVENTS_THAT_ALWAYS_BRING_ACCOUNT.some((p) => eventLocal?.startsWith(p));
    const { data, error } = await admin
      .from("channel_sessions")
      .select("zernio_account_id")
      .eq("organization_id", input.session.organization_id)
      .eq("id", input.session.id)
      .maybeSingle();
    if (error) throw new Error("zernio_session_lookup_failed");
    const accountOfSession = (data as { zernio_account_id?: string | null } | null)?.zernio_account_id ?? null;
    return accountOfSession !== null && accountOfEvent === accountOfSession;
  }
  return true;
}

const EVENTS_THAT_ALWAYS_BRING_ACCOUNT = ["message.", "whatsapp.template."];

export function contaDoEventoZernio(rawBody: string): string | null {
  return headerOfEventZernio(rawBody).conta;
}

function headerOfEventZernio(rawBody: string): { evento: string | null; conta: string | null } {
  let p: unknown;
  try {
    p = JSON.parse(rawBody);
  } catch {
    return { evento: null, conta: null };
  }
  if (!p || typeof p !== "object") return { evento: null, conta: null };
  const o = p as Record<string, unknown>;
  const accountLocal = o.account && typeof o.account === "object" ? (o.account as Record<string, unknown>) : null;
  const value = accountLocal?.id ?? accountLocal?.accountId ?? o.accountId;
  return {
    evento: typeof o.event === "string" ? o.event : null,
    conta: typeof value === "string" && value.length > 0 ? value : null,
  };
}

export async function handleInboundWebhook(
  admin: SupabaseClient,
  input: InboundWebhookInput,
): Promise<InboundWebhookOutcome> {
  const provider = input.session.provider as ChannelProvider;

  switch (provider) {
    case CHANNEL_PROVIDER_SOCIAL:
    case CHANNEL_PROVIDER_ZERNIO:
      return zernioInbound(admin, input);
    case CHANNEL_PROVIDER_DATAFY:
      return datafyInbound(admin, input);
    case CHANNEL_PROVIDER_TELEGRAM:
      return telegramInbound(admin, input);
    default:
      return { ok: false, code: "provider_mismatch", message: "channel doesn't receive through this route" };
  }
}

export const EVENTOS_QUE_RESPONDEM_ANTES = ["message.received", "message.sent"] as const;

export { CANAIS_QUE_RESPONDEM_ANTES };

export function processaDepoisDeResponder(provider: string, rawBody: string): boolean {
  if (!CANAIS_QUE_RESPONDEM_ANTES.includes(provider)) return false;
  const read = lerEnvelopeZernio(rawBody);
  if (!read.ok) return false;
  const eventLocal2 = read.envelope.event;
  return typeof eventLocal2 === "string" && (EVENTOS_QUE_RESPONDEM_ANTES as readonly string[]).includes(eventLocal2);
}

export async function processarEventoAceito(
  admin: SupabaseClient,
  input: { session: InboundWebhookInput["session"]; rawBody: string; retomada?: boolean },
): Promise<InboundWebhookOutcome> {
  if (!CANAIS_QUE_RESPONDEM_ANTES.includes(input.session.provider)) {
    return { ok: false, code: "provider_mismatch", message: "channel doesn't reply before processing" };
  }
  return zernioEventChecked(admin, input.session, input.rawBody, input.retomada);
}

export function mensagemDaEntradaAceita(rawBody: string): ZernioInboundMessage | null {
  const readLocal = lerEnvelopeZernio(rawBody);
  if (!readLocal.ok) return null;
  return parseZernioInbound(readLocal.envelope);
}

async function zernioInbound(
  admin: SupabaseClient,
  input: InboundWebhookInput,
): Promise<InboundWebhookOutcome> {
  // Fail-closed, sem a exceção que virou regra no canal por QR:
  if (!input.secret || input.secret.length < MIN_SECRET_LEN) {
    return { ok: false, code: "unauthorized", message: "webhook_secret_unavailable" };
  }

  const subscription = input.headers.get("x-zernio-signature");
  if (!verifyZernioSignature(input.rawBody, subscription, input.secret)) {
    return { ok: false, code: "unauthorized", message: "bad_signature" };
  }

  return zernioEventChecked(admin, input.session, input.rawBody);
}

async function zernioEventChecked(
  admin: SupabaseClient,
  session: InboundWebhookInput["session"],
  rawBody: string,
  resumption = false,
): Promise<InboundWebhookOutcome> {
  const input = { session, rawBody };

  const readLocal2 = lerEnvelopeZernio(input.rawBody);
  if (!readLocal2.ok) {
    if (readLocal2.motivo === "json_invalido") {
      return { ok: false, code: "invalid_json", message: "invalid_json" };
    }
    return {
      ok: false,
      code: "contrato_violado",
      message: `payload outside the channel's contract: ${readLocal2.campos.join(", ")}`,
    };
  }
  const payload = readLocal2.envelope;
  if (input.session.provider === CHANNEL_PROVIDER_SOCIAL) {
    const result = await ingestSocialInbound(admin, input.session.organization_id, input.session.id, payload);
    return { ok: true, body: { ...result } };
  }

  if (payload.event?.startsWith("whatsapp.number.")) {
    const ofEvent = payload.number?.phoneNumber;
    const ofSession = input.session.phone_number;
    if (!ofEvent || !ofSession) {
      return { ok: true, body: { status: "ignored", reason: "numero_sem_comparacao" } };
    }
    if (!samePhone(ofEvent, ofSession)) {
      return { ok: true, body: { status: "ignored", reason: "evento_de_outro_numero" } };
    }
  }

  const notice = avisoDoEvento(payload);
  if (notice) {
    const mirrored = await atualizarEspelhoDoTemplate(
      admin,
      input.session.organization_id,
      payload,
      input.session.id,
    );

    const health = saudeDoEvento(payload);
    if (health) {
      const outcome = await sincronizarSaudeDaConexao(
        admin,
        { id: input.session.id, organization_id: input.session.organization_id, status: health.status },
        health,
        input.session.display_name ?? input.session.phone_number ?? "no name",
        "empurrao",
      );
      return { ok: true, body: { status: "saude", kind: notice.kind, desfecho: outcome, espelhado: mirrored } };
    }

    const outcomeLocal = await registrarAviso(admin, input.session.organization_id, notice);
    return { ok: true, body: { status: "aviso", kind: notice.kind, desfecho: outcomeLocal, espelhado: mirrored } };
  }

  const editing = parseZernioEdicao(payload);
  if (editing) {
    const outcomeLocal2 = await aplicarEdicaoZernio(admin, input.session.organization_id, editing);
    return { ok: true, body: { status: "edicao", tipo: editing.tipo, desfecho: outcomeLocal2 } };
  }

  const r = await ingestZernioInbound(admin, {
    organizationId: input.session.organization_id,
    channelSessionId: input.session.id,
    payload,
    retomada: resumption,
  });
  return { ok: true, body: { ...r } };
}

async function datafyInbound(
  admin: SupabaseClient,
  input: InboundWebhookInput,
): Promise<InboundWebhookOutcome> {
  if (!verifyInboundWebhookSignature(input.session.provider, input.rawBody, input.headers, input.secret)) {
    return { ok: false, code: "unauthorized", message: "bad_signature" };
  }

  const readLocal3 = lerEnvelopeMeta(input.rawBody);
  if (!readLocal3.ok) {
    if (readLocal3.motivo === "json_invalido") {
      return { ok: false, code: "invalid_json", message: "invalid_json" };
    }
    return {
      ok: false,
      code: "contrato_violado",
      message: `payload outside the channel's contract: ${readLocal3.campos.join(", ")}`,
    };
  }

  const orgId = input.session.organization_id;
  const refs = await graphPartnerRefsDaSessao(admin, orgId, input.session.id);
  const events = parseMetaWebhook(readLocal3.envelope);
  const outcomesLocal: string[] = [];
  const now = new Date().toISOString();
  let deletedItemsOfCalendar: ApagadosNoLote | null | undefined;
  let skippedItemsByHolderDeleted = 0;
  let skippedItemsByContactAnonymized = 0;

  for (const e of events) {
    if (refs.wabaId && e.wabaId && e.wabaId !== refs.wabaId) {
      outcomesLocal.push("outra_conta");
      continue;
    }
    if (e.kind === "inbound_message") {
      if (e.phoneNumberId !== refs.phoneNumberId) {
        outcomesLocal.push("outro_numero");
        continue;
      }
      const r = await ingestMetaInbound(admin, e, {
        organizationId: orgId,
        channelSessionId: input.session.id,
      });
      outcomesLocal.push(r.status);
      continue;
    }
    if (e.kind === "outbound_echo") {
      if (e.phoneNumberId !== refs.phoneNumberId) {
        outcomesLocal.push("outro_numero");
        continue;
      }
      const r = await ingestMetaEcho(admin, e, {
        organizationId: orgId,
        channelSessionId: input.session.id,
      });
      outcomesLocal.push(`eco:${r.status}`);
      continue;
    }
    if (e.kind === "app_contact_sync") {
      if (e.phoneNumberId !== refs.phoneNumberId) {
        outcomesLocal.push("outro_numero");
        continue;
      }
      if (deletedItemsOfCalendar === undefined) {
        const batch = await perguntarTitularesApagadosNoLote(
          admin,
          orgId,
          events.filter((x) => x.kind === "app_contact_sync").map((x) => x.phone),
        );
        deletedItemsOfCalendar = batch.erro ? null : batch.apagados;
        if (batch.erro) {
          logger.error("[meta.ingest] a pergunta do titular apagado no lote falhou", {
            organization_id: orgId,
            erro: batch.erro,
          });
        }
      }
      const r = await ingestMetaAppContactSync(
        admin,
        e,
        { organizationId: orgId, channelSessionId: input.session.id },
        deletedItemsOfCalendar ?? undefined,
      );
      outcomesLocal.push(`contato:${r.status}`);
      if (r.status === "ignored" && r.reason === MOTIVO_TITULAR_APAGADO) {
        skippedItemsByHolderDeleted += 1;
      }
      if (r.status === "ignored" && r.reason === MOTIVO_CONTATO_ANONIMIZADO) {
        skippedItemsByContactAnonymized += 1;
      }
      continue;
    }
    if (e.kind === "message_status") {
      await admin
        .from("messages")
        .update({ status: e.status === "failed" ? "failed" : "sent", updated_at: now })
        .eq("organization_id", orgId)
        .eq("external_id", e.externalId);
      outcomesLocal.push("status");
      continue;
    }
    if (e.kind === "template_status") {
      const { data: mirroredLocal, error } = await admin
        .from("meta_templates")
        .update({ status: e.event, rejected_reason: e.reason, updated_at: now })
        .eq("organization_id", orgId)
        .eq("channel_session_id", input.session.id)
        .eq("name", e.templateName)
        .eq("language", e.templateLanguage)
        .select("id");
      let outcomeLocal3 = "modelo_nao_atualizado";
      if (!error && (mirroredLocal?.length ?? 0) > 0) {
        outcomeLocal3 = desfechoDoAviso(
          await avisarStatusDoModelo(
            admin,
            { organizationId: orgId, channelSessionId: input.session.id },
            e,
          ),
        );
      }
      outcomesLocal.push(outcomeLocal3);
      continue;
    }
    outcomesLocal.push("ignorado");
  }

  if (skippedItemsByHolderDeleted > 0 || skippedItemsByContactAnonymized > 0) {
    logger.info("[meta.ingest] contatos da agenda não sincronizados por LGPD", {
      organization_id: orgId,
      pulados_por_titular_apagado: skippedItemsByHolderDeleted,
      pulados_por_contato_anonimizado: skippedItemsByContactAnonymized,
    });
  }

  return { ok: true, body: { received: events.length, outcomes: outcomesLocal } };
}

async function telegramInbound(
  admin: SupabaseClient,
  input: InboundWebhookInput,
): Promise<InboundWebhookOutcome> {
  if (!verifyInboundWebhookSignature(input.session.provider, input.rawBody, input.headers, input.secret)) {
    return { ok: false, code: "unauthorized", message: "bad_signature" };
  }

  let payload: unknown;
  try {
    payload = JSON.parse(input.rawBody);
  } catch {
    return { ok: false, code: "invalid_json", message: "invalid_json" };
  }

  const resultLocal = await ingestTelegramInbound(admin, {
    organizationId: input.session.organization_id,
    channelSessionId: input.session.id,
    payload,
  });

  return { ok: true, body: { ...resultLocal } };
}
