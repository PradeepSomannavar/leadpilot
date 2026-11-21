/** O que o webhook do Telegram TRAZ e como se prova que é dele — módulo puro. */
import { timingSafeEqual } from "node:crypto";

/** O cabeçalho que o Telegram devolve com o `secret_token` do `setWebhook`. */
export const TELEGRAM_SECRET_HEADER = "x-telegram-bot-api-secret-token";

/**
 * O host da Bot API. Público e um só para o mundo — por isso o padrão é o real,
 * e a instalação que não configura nada continua falando com ele.
 */
const BASE_PADRAO_DA_BOT_API = "https://api.telegram.org";

/** A variável que aponta a base para outro lugar (prova em tela, homólogo). */
const CHAVE_DA_BASE = "TELEGRAM_API_BASE_URL";

/** A base da Bot API **desta instalação**, sem barra no fim. */
export function telegramApiBase(): string {
  const daVariavel = process.env[CHAVE_DA_BASE]?.trim();
  if (!daVariavel) return BASE_PADRAO_DA_BOT_API;
  const aceita = baseAceita(daVariavel);
  if (aceita) return aceita;
  // Recusa ABERTA no log, fechada na ação: o valor ruim não derruba o envio e
  // não some em silêncio — é a mesma doutrina de `hostAceito` na Graph.
  console.warn(
    `[telegram] ${CHAVE_DA_BASE}="${daVariavel}" não é uma base http(s) absoluta — usando a Bot API real.`,
  );
  return BASE_PADRAO_DA_BOT_API;
}

/** O que a variável aponta, ou `null` quando não serve como base. */
function baseAceita(valor: string): string | null {
  let url: URL;
  try {
    url = new URL(valor);
  } catch {
    return null;
  }
  // `new URL` aceita `ftp:` e `file:`; destino de chamada que aceitasse isso é
  // pior do que não ter override.
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (!url.hostname) return null;
  // Consulta e fragmento não fazem parte de uma base; barra no fim é aparada
  // para não virar `//bot<token>` depois.
  return `${url.protocol}//${url.host}${url.pathname.replace(/\/+$/, "")}`;
}

/** O update veio do Telegram DESTA sessão? */
export function verifyTelegramSecretToken(header: string | null, secret: string | null): boolean {
  if (!header || !secret || secret.length < 16) return false;
  const a = Buffer.from(header, "utf8");
  const b = Buffer.from(secret, "utf8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

/** Uma mensagem de texto que o bot recebeu, já no vocabulário do CRM. */
export interface TelegramInbound {
  /** `tg:<robô>:<conversa>:<mensagem>` — a chave do `unique (org, external_id)`. */
  externalId: string;
  /** `chat.id` — é o que endereça a resposta (`sendMessage.chat_id`). */
  chatId: string;
  /** `from.id` — a pessoa; entra em `contacts.social_identity`. */
  userId: string;
  text: string;
  /** Nome para a ficha: primeiro + último, ou o `@username`. */
  displayName: string | null;
  /** `message.date` (epoch em segundos) convertido — a hora em que o cliente escreveu. */
  sentAt: string;
}

export type TelegramRead =
  | { ok: true; update: TelegramInbound }
  /** JSON válido, mas fora do que a v1 atende (grupo, mídia, callback, edição). */
  | { ok: false; motivo: "sem_interesse"; detalhe: string }
  | { ok: false; motivo: "json_invalido"; detalhe: string };

/** O id canônico de uma mensagem: `tg:<robô>:<conversa>:<mensagem>`. */
export function telegramExternalId(
  botId: string,
  chatId: string,
  messageId: number | string,
): string {
  return `tg:${botId}:${chatId}:${messageId}`;
}

/** `contacts.social_identity` do Telegram: `telegram:<robô>:<usuário>`. */
export function telegramIdentity(botId: string, userId: string): string {
  return `telegram:${botId}:${userId}`;
}

function texto(valor: unknown): string | null {
  return typeof valor === "string" && valor.trim().length > 0 ? valor : null;
}

function idDe(valor: unknown): string | null {
  if (typeof valor === "number" && Number.isFinite(valor)) return String(valor);
  return texto(valor);
}

/** Lê um update do Telegram. */
export function readTelegramUpdate(payload: unknown, botId: string): TelegramRead {
  // Array também é `typeof === "object"`, e nenhum update do Telegram é lista:
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return { ok: false, motivo: "json_invalido", detalhe: "body isn't an object" };
  }
  const update = payload as Record<string, unknown>;
  const msg = update.message;
  if (!msg || typeof msg !== "object") {
    // Pode ser `edited_message`, `callback_query`, `my_chat_member`… A v1 não
    // atende nenhum; responder 200 é o certo (não queremos reentrega).
    const tipo = Object.keys(update).find((k) => k !== "update_id");
    return { ok: false, motivo: "sem_interesse", detalhe: `update.${tipo ?? "desconhecido"}` };
  }

  const m = msg as Record<string, unknown>;
  const chat = m.chat && typeof m.chat === "object" ? (m.chat as Record<string, unknown>) : null;
  const de = m.from && typeof m.from === "object" ? (m.from as Record<string, unknown>) : null;
  const chatId = idDe(chat?.id);
  if (!chatId) return { ok: false, motivo: "json_invalido", detalhe: "message.chat.id" };
  if (chat?.type !== "private") {
    return { ok: false, motivo: "sem_interesse", detalhe: `chat.type=${String(chat?.type)}` };
  }
  // O bot recusando e recebendo de outro bot não é atendimento.
  if (de?.is_bot === true) return { ok: false, motivo: "sem_interesse", detalhe: "from.is_bot" };

  const userId = idDe(de?.id);
  if (!userId) return { ok: false, motivo: "json_invalido", detalhe: "message.from.id" };
  const messageId = idDe(m.message_id);
  if (!messageId) return { ok: false, motivo: "json_invalido", detalhe: "message.message_id" };

  // Mídia (foto, documento, áudio, voz) chega com `caption` ou sem nada.
  const text = texto(m.text);
  if (!text) {
    const tipoDeMidia = [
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
    return { ok: false, motivo: "sem_interesse", detalhe: tipoDeMidia ?? "sem_texto" };
  }

  const nome = [texto(de?.first_name), texto(de?.last_name)].filter(Boolean).join(" ");
  const displayName = nome || texto(de?.username);
  const segundos = typeof m.date === "number" && Number.isFinite(m.date) ? m.date : null;

  return {
    ok: true,
    update: {
      externalId: telegramExternalId(botId, chatId, messageId),
      chatId,
      userId,
      text,
      displayName,
      sentAt: segundos ? new Date(segundos * 1000).toISOString() : new Date().toISOString(),
    },
  };
}
