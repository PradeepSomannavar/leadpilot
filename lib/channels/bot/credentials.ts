import type { SupabaseClient } from "@supabase/supabase-js";

import { decryptWebhookSecret } from "@/lib/webhooks/secrets";

import { ARCHIVED_AT, queryTolerantToMissingArchived } from "../archived";
import { telegramApiBase } from "./webhook";

export interface TelegramCredentials {
  botId: string;
  token: string;
}

export interface TelegramCredsLookup {
  organizationId: string;
  botId: string;
}

export function telegramApiUrl(token: string, method: string): string {
  return `${telegramApiBase()}/bot${token}/${method}`;
}

interface TelegramEnvelope<T> {
  ok?: boolean;
  result?: T;
  description?: string;
  error_code?: number;
  parameters?: { retry_after?: number };
}

export async function telegramRequest<T>(
  token: string,
  method: string,
  body?: Record<string, unknown>,
): Promise<T> {
  const res = await fetch(telegramApiUrl(token, method), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body ?? {}),
    signal: AbortSignal.timeout(20_000),
  });

  const json = (await res.json().catch(() => null)) as TelegramEnvelope<T> | null;

  if (!res.ok || !json?.ok) {
    const codeLocal = json?.error_code ?? res.status;
    const reason = json?.description ?? res.statusText;
    const wait = json?.parameters?.retry_after;
    throw new Error(
      `telegram_${method.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`)}_failed: ${codeLocal} ${reason}` +
        (wait ? ` (retry_after=${wait}s)` : ""),
    );
  }

  return json.result as T;
}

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

  const encrypted = (data as { telegram_token_encrypted?: unknown } | null)?.telegram_token_encrypted;
  if (!data || !encrypted) return null;

  const token = await decryptWebhookSecret(admin, encrypted as string);
  if (!token) return null;

  return { botId: (data as { telegram_bot_id: string }).telegram_bot_id, token };
}

export interface TelegramBotInfo {
  id: string;
  username: string | null;
  firstName: string | null;
  canJoinGroups: boolean;
}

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
