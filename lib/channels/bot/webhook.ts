import { timingSafeEqual } from "node:crypto";

export const TELEGRAM_SECRET_HEADER = "x-telegram-bot-api-secret-token";

const BASE_DEFAULT_OF_BOT_API = "https://api.telegram.org";

const KEY_OF_BASE = "TELEGRAM_API_BASE_URL";

export function telegramApiBase(): string {
  const ofVariable = process.env[KEY_OF_BASE]?.trim();
  if (!ofVariable) return BASE_DEFAULT_OF_BOT_API;
  const accepts = baseAccepts(ofVariable);
  if (accepts) return accepts;
  console.warn(
    `[telegram] ${KEY_OF_BASE}="${ofVariable}" não é uma base http(s) absoluta — usando a Bot API real.`,
  );
  return BASE_DEFAULT_OF_BOT_API;
}

function baseAccepts(value: string): string | null {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (!url.hostname) return null;
  return `${url.protocol}//${url.host}${url.pathname.replace(/\/+$/, "")}`;
}

export function verifyTelegramSecretToken(header: string | null, secret: string | null): boolean {
  if (!header || !secret || secret.length < 16) return false;
  const a = Buffer.from(header, "utf8");
  const b = Buffer.from(secret, "utf8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export interface TelegramInbound {
  externalId: string;
  chatId: string;
  userId: string;
  text: string;
  displayName: string | null;
  sentAt: string;
}

export type TelegramRead =
  | { ok: true; update: TelegramInbound }
  | { ok: false; motivo: "sem_interesse"; detalhe: string }
  | { ok: false; motivo: "json_invalido"; detalhe: string };

export function telegramExternalId(
  botId: string,
  chatId: string,
  messageId: number | string,
): string {
  return `tg:${botId}:${chatId}:${messageId}`;
}

export function telegramIdentity(botId: string, userId: string): string {
  return `telegram:${botId}:${userId}`;
}

function textLocal(valueLocal: unknown): string | null {
  return typeof valueLocal === "string" && valueLocal.trim().length > 0 ? valueLocal : null;
}

function idOf(valueLocal2: unknown): string | null {
  if (typeof valueLocal2 === "number" && Number.isFinite(valueLocal2)) return String(valueLocal2);
  return textLocal(valueLocal2);
}

export function readTelegramUpdate(payload: unknown, botId: string): TelegramRead {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return { ok: false, motivo: "json_invalido", detalhe: "body isn't an object" };
  }
  const update = payload as Record<string, unknown>;
  const msg = update.message;
  if (!msg || typeof msg !== "object") {
    const typeLocal = Object.keys(update).find((k) => k !== "update_id");
    return { ok: false, motivo: "sem_interesse", detalhe: `update.${typeLocal ?? "desconhecido"}` };
  }

  const m = msg as Record<string, unknown>;
  const chat = m.chat && typeof m.chat === "object" ? (m.chat as Record<string, unknown>) : null;
  const of = m.from && typeof m.from === "object" ? (m.from as Record<string, unknown>) : null;
  const chatId = idOf(chat?.id);
  if (!chatId) return { ok: false, motivo: "json_invalido", detalhe: "message.chat.id" };
  if (chat?.type !== "private") {
    return { ok: false, motivo: "sem_interesse", detalhe: `chat.type=${String(chat?.type)}` };
  }
  if (of?.is_bot === true) return { ok: false, motivo: "sem_interesse", detalhe: "from.is_bot" };

  const userId = idOf(of?.id);
  if (!userId) return { ok: false, motivo: "json_invalido", detalhe: "message.from.id" };
  const messageId = idOf(m.message_id);
  if (!messageId) return { ok: false, motivo: "json_invalido", detalhe: "message.message_id" };

  const text = textLocal(m.text);
  if (!text) {
    const typeOfMedia = [
      "photo",
      "document",
      "audio",
      "voice",
      "video",
      "video_note",
      "sticker",
      "location",
      "contact",
    ].find((k) => m[k] !== undefined);
    return { ok: false, motivo: "sem_interesse", detalhe: typeOfMedia ?? "sem_texto" };
  }

  const name = [textLocal(of?.first_name), textLocal(of?.last_name)].filter(Boolean).join(" ");
  const displayName = name || textLocal(of?.username);
  const seconds = typeof m.date === "number" && Number.isFinite(m.date) ? m.date : null;

  return {
    ok: true,
    update: {
      externalId: telegramExternalId(botId, chatId, messageId),
      chatId,
      userId,
      text,
      displayName,
      sentAt: seconds ? new Date(seconds * 1000).toISOString() : new Date().toISOString(),
    },
  };
}
