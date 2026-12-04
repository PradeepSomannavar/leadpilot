import { createHmac, timingSafeEqual } from "node:crypto";

import { parseMetaInboundContact } from "@/lib/channels/meta/contact-card";
import type { SharedContact } from "@/lib/messaging/contact-card";
import type { MetaWebhookEnvelope } from "./envelope";

export function metaPodeReceber(
  source: Record<string, string | undefined> = process.env,
): boolean {
  const full = (nameLocal: string): boolean => (source[nameLocal] ?? "").trim() !== "";
  return full("META_WEBHOOK_VERIFY_TOKEN") && full("META_APP_SECRET");
}

export function verifyMetaSignature(
  rawBody: string,
  signatureHeader: string | null,
  appSecret: string,
): boolean {
  if (!signatureHeader || !appSecret) return false;
  const [something, received] = signatureHeader.split("=");
  if (something !== "sha256" || !received) return false;

  const expected = createHmac("sha256", appSecret).update(rawBody, "utf8").digest("hex");
  // timingSafeEqual estoura se os tamanhos diferem — comparar antes evita
  // transformar assinatura malformada em exceção 500.
  if (received.length !== expected.length) return false;
  return timingSafeEqual(Buffer.from(received, "hex"), Buffer.from(expected, "hex"));
}

export function verificationChallenge(
  params: URLSearchParams,
  expectedVerifyToken: string,
): string | null {
  if (params.get("hub.mode") !== "subscribe") return null;
  if (!expectedVerifyToken) return null;
  if (params.get("hub.verify_token") !== expectedVerifyToken) return null;
  return params.get("hub.challenge");
}

export interface TemplateStatusEvent {
  kind: "template_status";
  wabaId: string;
  templateName: string;
  templateLanguage: string;
  event: string;
  reason: string | null;
}

export interface InboundMessageEvent {
  kind: "inbound_message";
  wabaId: string;
  phoneNumberId: string;
  externalId: string;
  from: string;
  profileName: string | null;
  sentAt: Date;
  /** `text` | `audio` | `image` | `video` | `document` | `sticker` | `contact` | … */
  type: string;
  text: string | null;
  sharedContact?: SharedContact | null;
  media: {
    id: string;
    url: string | null;
    mime: string | null;
    voice: boolean;
    filename?: string | null;
  } | null;
  referral?: unknown;
}

export interface MessageStatusEvent {
  kind: "message_status";
  wabaId: string;
  externalId: string;
  status: string;
  recipient: string | null;
  errorCode: number | null;
  errorTitle: string | null;
}

export interface OutboundEchoEvent {
  kind: "outbound_echo";
  wabaId: string;
  phoneNumberId: string;
  externalId: string;
  to: string;
  sentAt: Date;
  /** `text` | `image` | `video` | `document` | `contact` | … */
  type: string;
  text: string | null;
  sharedContact?: SharedContact | null;
  media: {
    id: string;
    url: string | null;
    mime: string | null;
    voice: boolean;
    filename?: string | null;
  } | null;
}

export interface AppContactSyncEvent {
  kind: "app_contact_sync";
  wabaId: string;
  phoneNumberId: string;
  phone: string;
  name: string | null;
  action: string;
}

export interface ReactionEvent {
  kind: "reaction";
  wabaId: string;
  phoneNumberId: string;
  externalId: string;
  from: string;
  emoji: string | null;
  targetExternalId: string;
  sentAt: Date;
}

export type MetaWebhookEvent =
  | TemplateStatusEvent
  | MessageStatusEvent
  | InboundMessageEvent
  | OutboundEchoEvent
  | AppContactSyncEvent
  | ReactionEvent;

export type { MetaWebhookEnvelope } from "./envelope";

export function normalizeRejectedReason(v: unknown): string | null {
  const s = typeof v === "string" && v.length > 0 ? v : null;
  return s === null || s.toUpperCase() === "NONE" ? null : s;
}

function str(v: unknown): string | null {
  return typeof v === "string" && v.length > 0 ? v : null;
}

function objectSimple(v: unknown): Record<string, unknown> | null {
  return typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

function textOfClick(raw: Record<string, unknown>, typeLocal: string): string | null {
  if (typeLocal === "button") {
    const b = raw.button as Record<string, unknown> | undefined;
    return str(b?.text) ?? str(b?.payload);
  }
  const i = raw.interactive as Record<string, unknown> | undefined;
  const r = (i?.button_reply ?? i?.list_reply) as Record<string, unknown> | undefined;
  return str(r?.title) ?? str(r?.id);
}

export function parseMetaWebhook(envelope: MetaWebhookEnvelope): MetaWebhookEvent[] {
  const out: MetaWebhookEvent[] = [];
  if (envelope?.object !== "whatsapp_business_account") return out;

  for (const entry of envelope.entry ?? []) {
    const wabaId = str(entry.id) ?? "";
    for (const change of entry.changes ?? []) {
      const v = change.value ?? {};

      if (change.field === "message_template_status_update") {
        const name = str(v.message_template_name);
        const language = str(v.message_template_language);
        if (!name || !language) continue;
        out.push({
          kind: "template_status",
          wabaId,
          templateName: name,
          templateLanguage: language,
          event: str(v.event) ?? "UNKNOWN",
          reason: normalizeRejectedReason(v.reason),
        });
        continue;
      }

      if (change.field === "messages" && Array.isArray(v.messages)) {
        const meta = (v.metadata ?? {}) as Record<string, unknown>;
        const contactsLocal = Array.isArray(v.contacts) ? (v.contacts as Record<string, unknown>[]) : [];
        for (const raw of v.messages as Record<string, unknown>[]) {
          const id = str(raw.id);
          const from = str(raw.from);
          if (!id || !from) continue;

          const profileLocal = contactsLocal.find((c) => str(c.wa_id) === from);
          const typeLocal2 = str(raw.type) ?? "unknown";

          if (typeLocal2 === "reaction") {
            const core = objectSimple(raw.reaction);
            const target = str(core?.message_id);
            if (!target) continue;
            out.push({
              kind: "reaction",
              wabaId,
              phoneNumberId: str(meta.phone_number_id) ?? "",
              externalId: id,
              from,
              emoji: str(core?.emoji),
              targetExternalId: target,
              sentAt: new Date(Number(str(raw.timestamp) ?? "0") * 1000),
            });
            continue;
          }

          const clickOfButton = typeLocal2 === "button" || typeLocal2 === "interactive";
          const bodyMedia =
            typeLocal2 !== "contacts" && !clickOfButton ? (raw[typeLocal2] as Record<string, unknown> | undefined) : undefined;
          const sharedContact = typeLocal2 === "contacts" ? parseMetaInboundContact(raw) : null;
          const typeCrm = typeLocal2 === "contacts" ? "contact" : clickOfButton ? "text" : typeLocal2;

          out.push({
            kind: "inbound_message",
            wabaId,
            phoneNumberId: str(meta.phone_number_id) ?? "",
            externalId: id,
            from,
            profileName: str((profileLocal?.profile as Record<string, unknown> | undefined)?.name),
            sentAt: new Date(Number(str(raw.timestamp) ?? "0") * 1000),
            type: typeCrm,
            text: clickOfButton
              ? textOfClick(raw, typeLocal2)
              : typeCrm === "text"
                ? str((raw.text as Record<string, unknown>)?.body)
                : sharedContact?.name ?? null,
            ...(sharedContact ? { sharedContact } : {}),
            media:
              bodyMedia && str(bodyMedia.id)
                ? {
                    id: str(bodyMedia.id)!,
                    url: str(bodyMedia.url),
                    mime: str(bodyMedia.mime_type),
                    voice: bodyMedia.voice === true,
                    filename: str(bodyMedia.filename),
                  }
                : null,
            referral: raw.referral ?? null,
          });
        }
        continue;
      }

      if (change.field === "messages" && Array.isArray(v.statuses)) {
        for (const raw of v.statuses as Record<string, unknown>[]) {
          const id = str(raw.id);
          if (!id) continue;
          const errors = Array.isArray(raw.errors)
            ? (raw.errors as Record<string, unknown>[])
            : [];
          const first = errors[0] ?? {};
          out.push({
            kind: "message_status",
            wabaId,
            externalId: id,
            status: str(raw.status) ?? "unknown",
            recipient: str(raw.recipient_id),
            errorCode: typeof first.code === "number" ? first.code : null,
            errorTitle: str(first.title),
          });
        }
      }
      if (change.field === "smb_message_echoes" && Array.isArray(v.message_echoes)) {
        const meta = (v.metadata ?? {}) as Record<string, unknown>;
        for (const raw of v.message_echoes as Record<string, unknown>[]) {
          const id = str(raw.id);
          const to = str(raw.to);
          const typeLocal3 = str(raw.type) ?? "unknown";
          if (!id || !to) continue;
          if (typeLocal3 === "revoke" || typeLocal3 === "edit") continue;

          const bodyMediaLocal = typeLocal3 !== "contacts" ? (raw[typeLocal3] as Record<string, unknown> | undefined) : undefined;
          const sharedContact = typeLocal3 === "contacts" ? parseMetaInboundContact(raw) : null;
          const typeCrmLocal = typeLocal3 === "contacts" ? "contact" : typeLocal3;
          out.push({
            kind: "outbound_echo",
            wabaId,
            phoneNumberId: str(meta.phone_number_id) ?? "",
            externalId: id,
            to,
            sentAt: new Date(Number(str(raw.timestamp) ?? "0") * 1000),
            type: typeCrmLocal,
            text:
              typeCrmLocal === "text"
                ? str((raw.text as Record<string, unknown>)?.body)
                : sharedContact?.name ?? str(bodyMediaLocal?.caption),
            ...(sharedContact ? { sharedContact } : {}),
            media:
              bodyMediaLocal && str(bodyMediaLocal.id)
                ? {
                    id: str(bodyMediaLocal.id)!,
                    url: str(bodyMediaLocal.url),
                    mime: str(bodyMediaLocal.mime_type),
                    voice: bodyMediaLocal.voice === true,
                    filename: str(bodyMediaLocal.filename),
                  }
                : null,
          });
        }
        continue;
      }
      if (change.field === "smb_app_state_sync" && Array.isArray(v.state_sync)) {
        const meta = (v.metadata ?? {}) as Record<string, unknown>;
        for (const raw of v.state_sync as Record<string, unknown>[]) {
          if (str(raw.type) !== "contact") continue;
          const contactLocal = (raw.contact ?? {}) as Record<string, unknown>;
          const phone = str(contactLocal.phone_number);
          if (!phone) continue;
          out.push({
            kind: "app_contact_sync",
            wabaId,
            phoneNumberId: str(meta.phone_number_id) ?? "",
            phone,
            name: str(contactLocal.full_name) ?? str(contactLocal.first_name),
            action: str(raw.action) ?? "add",
          });
        }
        continue;
      }
    }
  }
  return out;
}
