import { z } from "zod";

import { TYPE_LABEL } from "@/lib/messaging/previa-da-mensagem";

import { NOTIFY_KINDS } from "./kinds";
import { NOTIFY_UI_CATEGORIES } from "./prefs";

export const PUSH_PAYLOAD_MAX = 140;

/**
 * O contrato com o funil (`./web_push.ts`), que decide o que aparece com a
 * tela bloqueada (`./tela-bloqueada.ts`):
 */
export const pushPayloadSchema = z.object({
  title: z.string().min(1),
  body: z.string(),
  tag: z.string().optional(),
  href: z.string().optional(),
  icon: z.string().optional(),
  corpoSemPrevia: z.string().optional(),

  tipo: z.enum(NOTIFY_UI_CATEGORIES).optional(),
});

export type PushPayload = z.infer<typeof pushPayloadSchema>;

export function buildInboundPayload(input: {
  brand: string;
  conversationId: string | null;
  preview: string;
  contactName?: string | null;
  icon?: string | null;
  corpoSemPrevia?: string;
}): PushPayload {
  const title = input.contactName?.trim() || "New message";
  void input.brand;
  const body = truncate(input.preview);
  const prefix = NOTIFY_KINDS.message_inbound.tagPrefix;
  const tag = input.conversationId ? `${prefix}:${input.conversationId}` : prefix;
  const href = input.conversationId ? `/app/inbox?id=${input.conversationId}` : "/app/inbox";
  const icon = input.icon?.trim() || undefined;
  return { title, body, tag, href, icon, corpoSemPrevia: input.corpoSemPrevia, tipo: "message" };
}

const NEW_MESSAGE = "New message";


export function messageNoticeBody(
  type: string,
  preview: string | null | undefined,
): { body: string; corpoSemPrevia: string } {
  if (type === "text") return { body: truncate(preview?.trim() || NEW_MESSAGE), corpoSemPrevia: NEW_MESSAGE };
  const label = Object.hasOwn(TYPE_LABEL, type) ? TYPE_LABEL[type]! : NEW_MESSAGE;
  return { body: label, corpoSemPrevia: label };
}

export function truncate(text: string): string {
  const t = text.trim().replace(/\s+/g, " ");
  if (t.length <= PUSH_PAYLOAD_MAX) return t;
  return `${t.slice(0, PUSH_PAYLOAD_MAX - 1)}…`;
}
