import { createHmac, timingSafeEqual } from "node:crypto";
import { lerLocalizacao, type Localizacao } from "@/lib/messaging/localizacao";

/** Assinatura HMAC-SHA256 no header `X-Zernio-Signature`. */
export function verifyZernioSignature(
  rawBody: string,
  headerValue: string | null,
  secret: string,
): boolean {
  if (!secret || !headerValue) return false;

  const got = headerValue.startsWith("sha256=") ? headerValue.slice(7) : headerValue;
  const expected = createHmac("sha256", secret).update(rawBody, "utf8").digest("hex");

  const a = Buffer.from(got, "hex");
  const b = Buffer.from(expected, "hex");
  if (a.length !== b.length || a.length === 0) return false;
  return timingSafeEqual(a, b);
}

export type ZernioEventKind =
  | "message"
  | "status";

export interface ZernioInboundMessage {
  direction: "inbound" | "outbound";
  kind: ZernioEventKind;
  status?: "sent" | "delivered" | "read" | "failed";
  errorReason?: string | null;
  statusAt?: string | null;
  conversationId: string;
  externalId: string;
  accountId: string | null;
  text: string | null;
  attachments: { type: string; url: string }[];
  sentAt: string | null;
  identity: ZernioIdentity;
  referral: unknown;
  location?: Localizacao | null;
  sentVia?: string | null;
  broadcastId?: string | null;
}

export interface ZernioIdentity {
  phone: string | null;
  bsuid: string | null;
  username: string | null;
  displayName: string | null;
  anchor: { kind: "bsuid" | "phone"; value: string } | null;
}

type Raw = Record<string, unknown>;
const obj = (v: unknown): Raw | null =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Raw) : null;
const str = (v: unknown): string | null => (typeof v === "string" && v.length > 0 ? v : null);

export function resolveZernioIdentity(sender: Raw | null): ZernioIdentity {
  const s = sender ?? {};
  const phone = str(s.phoneNumber);
  const bsuid = str(s.businessScopedUserId);
  const username = str(s.whatsappUsername);
  const displayName = str(s.name) ?? str(s.displayName);

  const anchor = bsuid
    ? ({ kind: "bsuid", value: bsuid } as const)
    : phone
      ? ({ kind: "phone", value: phone } as const)
      : null;

  return { phone, bsuid, username, displayName, anchor };
}

const EVENTS_OF_MESSAGE = new Set(["message.received", "message.sent"]);
const EVENTS_OF_STATUS: Record<string, "delivered" | "read" | "failed"> = {
  "message.delivered": "delivered",
  "message.read": "read",
  "message.failed": "failed",
};

export interface ZernioEdicao {
  externalId: string;
  tipo: "edited" | "deleted";
  body: string | null;
}

export function parseZernioEdicao(payload: unknown): ZernioEdicao | null {
  const p = obj(payload);
  if (!p) return null;

  const eventLocal = str(p.event) ?? "";
  if (eventLocal !== "message.edited" && eventLocal !== "message.deleted") return null;

  const m = obj(p.message);
  if (!m) return null;
  if (str(m.platform) !== "whatsapp") return null;

  const externalId = str(m.platformMessageId) ?? str(m.id);
  if (!externalId) return null;

  return {
    externalId,
    tipo: eventLocal === "message.edited" ? "edited" : "deleted",
    body: str(m.content) ?? str(m.text) ?? str(m.body),
  };
}

export function parseZernioInbound(payload: unknown): ZernioInboundMessage | null {
  const p = obj(payload);
  if (!p) return null;

  const eventLocal2 = str(p.event) ?? "";
  const ofStatus = EVENTS_OF_STATUS[eventLocal2];
  if (!EVENTS_OF_MESSAGE.has(eventLocal2) && !ofStatus) return null;

  const m = obj(p.message);
  if (!m) return null;

  if (str(m.platform) !== "whatsapp") return null;

  const conversationId = str(m.conversationId);
  const externalId = str(m.platformMessageId) ?? str(m.id);
  if (!conversationId || !externalId) return null;

  const attachmentsRawItems = Array.isArray(m.attachments) ? m.attachments : [];
  const attachments = attachmentsRawItems
    .map((a) => obj(a))
    .filter((a): a is Raw => a !== null)
    .map((a) => ({ type: str(a.type) ?? "file", url: str(a.url) ?? "" }))
    .filter((a) => a.url.length > 0);

  const output = str(m.direction) === "outgoing";

  return {
    direction: output ? "outbound" : "inbound",
    kind: ofStatus ? "status" : "message",
    ...(ofStatus ? { status: ofStatus } : eventLocal2 === "message.sent" ? { status: "sent" as const } : {}),
    errorReason: ofStatus === "failed" ? explanationOfError(obj(p.error)) : null,
    ...(ofStatus ? { statusAt: str(p.statusAt) ?? str(p.timestamp) } : {}),
    conversationId,
    externalId,
    accountId: str(obj(p.account)?.id) ?? str(obj(p.account)?.accountId) ?? str(p.accountId),
    text: str(m.text),
    attachments,
    sentAt: str(m.sentAt),
    identity: output
      ? resolveZernioIdentity(participantOfConversation(obj(p.conversation)))
      : resolveZernioIdentity(obj(m.sender)),
    referral: obj(p.metadata)?.referral ?? m.referral ?? p.referral ?? null,
    ...pinOfEvent(p, m, Boolean(ofStatus)),
    ...(output ? { sentVia: str(m.sentVia), broadcastId: str(m.broadcastId) } : {}),
  };
}

function pinOfEvent(
  p: Raw,
  m: Raw,
  ofStatusLocal: boolean,
): { location?: Localizacao } {
  if (ofStatusLocal) return {};
  const location = lerLocalizacao(obj(p.metadata)?.location ?? obj(m.metadata)?.location);
  return location ? { location } : {};
}

function participantOfConversation(c: Raw | null): Raw | null {
  if (!c) return null;
  const id = str(c.participantId);
  if (!id) return null;
  const digits = id.replace(/\D/g, "");
  return {
    phoneNumber: digits.length >= 8 ? `+${digits}` : null,
    name: str(c.participantName),
  };
}

function explanationOfError(e: Raw | null): string | null {
  if (!e) return null;
  const codeLocal =
    typeof e.code === "number" ? String(e.code) : typeof e.code === "string" ? e.code : null;
  const parts = [codeLocal, str(e.title), str(e.explanation)].filter(Boolean);
  return parts.length > 0 ? parts.join(" — ") : null;
}

export function zernioMediaFetchInit(apiKey: string): RequestInit {
  return { headers: { Authorization: `Bearer ${apiKey}` } };
}
