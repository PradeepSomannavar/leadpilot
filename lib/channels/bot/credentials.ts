/** Credencial do bot do Telegram — **por sessão**, como os demais canais. */
import type { SupabaseClient } from "@supabase/supabase-js";

import { decryptWebhookSecret } from "@/lib/webhooks/secrets";

import { ARCHIVED_AT, queryTolerantToMissingArchived } from "../archived";
import { telegramApiBase } from "./webhook";

export interface TelegramCredentials {
  /** `channel_sessions.telegram_bot_id` — o `sessionRef` deste canal. */
  botId: string;
  token: string;
}

export interface TelegramCredsLookup {
  organizationId: string;
  botId: string;
}

/** A URL de um método da Bot API. */
export function telegramApiUrl(token: string, method: string): string {
  return `${telegramApiBase()}/bot${token}/${method}`;
}

/** Resposta crua da Bot API: `{ ok, result }` ou `{ ok: false, description, error_code }`. */
interface TelegramEnvelope<T> {
  ok?: boolean;
  result?: T;
  description?: string;
  error_code?: number;
  parameters?: { retry_after?: number };
}

/** Chama um método da Bot API e devolve o `result`. */
export async function telegramRequest<T>(
  token: string,
  method: string,
  body?: Record<string, unknown>,
): Promise<T> {
  const res = await fetch(telegramApiUrl(token, method), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body ?? {}),
    // Teto de espera: um provedor que pendura a conexão pendura o envio e o
    // turno do agente junto.
    signal: AbortSignal.timeout(20_000),
  });

  const json = (await res.json().catch(() => null)) as TelegramEnvelope<T> | null;

  if (!res.ok || !json?.ok) {
    const codigo = json?.error_code ?? res.status;
    const motivo = json?.description ?? res.statusText;
    const espera = json?.parameters?.retry_after;
    throw new Error(
      `telegram_${method.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`)}_failed: ${codigo} ${motivo}` +
        (espera ? ` (retry_after=${espera}s)` : ""),
    );
  }

  return json.result as T;
}

/**
 * O token gravado nesta sessão, ou `null` quando não há (canal ainda não
 * conectado, ou cifra indisponível porque a GUC da instalação não está posta).
 */
export async function telegramCredsForBotId(
  admin: SupabaseClient,
  lookup: TelegramCredsLookup,
): Promise<TelegramCredentials | null> {
  const { organizationId, botId } = lookup;
  if (!organizationId || !botId) return null;

  const base = () =>
    admin
      .from("channel_sessions")
      .select("telegram_bot_id, telegram_token_encrypted")
      .eq("organization_id", organizationId)
      .eq("telegram_bot_id", botId);

  const { data, error } = await queryTolerantToMissingArchived(
    () => base().is(ARCHIVED_AT, null).maybeSingle(),
    () => base().maybeSingle(),
  );
  if (error) {
    throw new Error(
      `telegram_creds_lookup_failed: ${error.code ?? "sem_codigo"} ${error.message ?? ""}`.trim(),
    );
  }

  const cifrado = (data as { telegram_token_encrypted?: unknown } | null)?.telegram_token_encrypted;
  if (!data || !cifrado) return null;

  const token = await decryptWebhookSecret(admin, cifrado as string);
  if (!token) return null;

  return { botId: (data as { telegram_bot_id: string }).telegram_bot_id, token };
}

/** O `getMe` do bot: prova que o token presta e devolve a identidade dele. */
export interface TelegramBotInfo {
  id: string;
  username: string | null;
  firstName: string | null;
  /** `true` quando o bot aceita entrar em grupo — a v1 não usa, mas a tela informa. */
  canJoinGroups: boolean;
}

/**
 * Confere o token com `getMe` ANTES de gravar — mesma decisão da conexão
 * oficial:
 */
export async function telegramGetMe(token: string): Promise<TelegramBotInfo> {
  const me = await telegramRequest<{
    id?: number;
    username?: string;
    first_name?: string;
    can_join_groups?: boolean;
  }>(token, "getMe");
  if (typeof me?.id !== "number") {
    throw new Error("telegram_get_me_invalid: response without the bot's id");
  }
  return {
    id: String(me.id),
    username: me.username ?? null,
    firstName: me.first_name ?? null,
    canJoinGroups: me.can_join_groups === true,
  };
}
