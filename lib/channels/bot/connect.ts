import { randomBytes } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";

import { metadataInicialDoCanal } from "@/lib/ai/elegibilidade/pre-go-live";
import { decryptWebhookSecret, encryptWebhookSecret } from "@/lib/webhooks/secrets";

import { CHANNEL_PROVIDER_TELEGRAM } from "../capabilities";
import { reactivateChannelSession } from "../reactivate";
import { telegramGetMe, telegramRequest, type TelegramBotInfo } from "./credentials";

export const ROTULO_DO_CANAL = "Telegram";

export const TELEGRAM_CHANNEL_PROVIDER = CHANNEL_PROVIDER_TELEGRAM;

export const BOT_CHANNEL_PROVIDER = CHANNEL_PROVIDER_TELEGRAM;

export interface TelegramSession {
  id: string;
  botId: string | null;
  displayName: string | null;
  status: string | null;
  webhookPathToken: string | null;
  hasToken: boolean;
  webhookSecretEncrypted: string | null;
  archivedAt: string | null;
}

const COLUMNS =
  "id, telegram_bot_id, display_name, status, webhook_path_token, telegram_token_encrypted, webhook_secret_encrypted, archived_at";

function toSession(row: Record<string, unknown> | null): TelegramSession | null {
  if (!row) return null;
  return {
    id: row.id as string,
    botId: (row.telegram_bot_id as string) ?? null,
    displayName: (row.display_name as string) ?? null,
    status: (row.status as string) ?? null,
    webhookPathToken: (row.webhook_path_token as string) ?? null,
    hasToken: !!row.telegram_token_encrypted,
    webhookSecretEncrypted: (row.webhook_secret_encrypted as string) ?? null,
    archivedAt: (row.archived_at as string) ?? null,
  };
}

export async function acharSessaoDoRobo(
  admin: SupabaseClient,
  organizationId: string,
): Promise<TelegramSession | null> {
  const { data, error } = await admin
    .from("channel_sessions")
    .select(COLUMNS)
    .eq("organization_id", organizationId)
    .eq("provider", TELEGRAM_CHANNEL_PROVIDER)
    .order("archived_at", { ascending: true, nullsFirst: true })
    .order("created_at", { ascending: false })
    .limit(1);
  if (error) throw new Error(`telegram_session_lookup_failed: ${error.message}`);
  return toSession((data as Record<string, unknown>[] | null)?.[0] ?? null);
}

export function novoSegredoDoWebhook(): string {
  return randomBytes(32).toString("hex");
}

export function novoTokenDeCaminho(): string {
  return randomBytes(24).toString("hex");
}

export async function registrarWebhookDoBot(
  token: string,
  url: string,
  secretToken: string,
): Promise<void> {
  await telegramRequest<boolean>(token, "setWebhook", {
    url,
    secret_token: secretToken,
    allowed_updates: ["message"],
    drop_pending_updates: false,
  });
}

export async function roboLigadoEmOutraConexao(
  admin: SupabaseClient,
  botId: string,
  sessionOwn: string | null,
): Promise<boolean> {
  let q = admin
    .from("channel_sessions")
    .select("id")
    .eq("provider", TELEGRAM_CHANNEL_PROVIDER)
    .eq("telegram_bot_id", botId)
    .is("archived_at", null);
  if (sessionOwn) q = q.neq("id", sessionOwn);
  const { data, error } = await q.limit(1);
  if (error) throw new Error(`telegram_bot_lookup_failed: ${error.message}`);
  return ((data as unknown[] | null) ?? []).length > 0;
}

export async function salvarSessaoDoRobo(
  admin: SupabaseClient,
  input: {
    organizationId: string;
    existente: TelegramSession | null;
    botId: string;
    tokenEncrypted: string;
    secretTokenEncrypted: string;
    webhookPathToken: string;
    displayName: string;
    userId: string;
    requestId: string;
  },
): Promise<{ error: string | null; channelSessionId: string | null }> {
  const rowLocal = {
    organization_id: input.organizationId,
    provider: TELEGRAM_CHANNEL_PROVIDER,
    telegram_bot_id: input.botId,
    telegram_token_encrypted: input.tokenEncrypted,
    webhook_secret_encrypted: input.secretTokenEncrypted,
    webhook_path_token: input.webhookPathToken,
    display_name: input.displayName,
    status: "WORKING",
  };

  if (input.existente) {
    const r = await reactivateChannelSession(
      admin,
      {
        organizationId: input.organizationId,
        channelSessionId: input.existente.id,
        archivedAt: input.existente.archivedAt,
      },
      rowLocal,
      {
        userId: input.userId,
        requestId: input.requestId,
        metadata: { provider: TELEGRAM_CHANNEL_PROVIDER, telegram_bot_id: input.botId },
      },
    );
    return { error: r.error?.message ?? null, channelSessionId: input.existente.id };
  }

  const { data, error } = await admin
    .from("channel_sessions")
    .insert({ ...rowLocal, metadata: metadataInicialDoCanal() })
    .select("id")
    .maybeSingle();
  return {
    error: error?.message ?? null,
    channelSessionId: (data as { id: string } | null)?.id ?? null,
  };
}

export interface ResultadoDaConexao {
  ok: true;
  bot: TelegramBotInfo;
  channelSessionId: string;
  webhookUrl: string;
}

export type DesfechoDaConexao =
  | ResultadoDaConexao
  | { ok: false; reason: string; status: number };

export async function conectarRobo(
  admin: SupabaseClient,
  input: {
    organizationId: string;
    token: string;
    existente: TelegramSession | null;
    webhookUrlBase: string;
    userId: string;
    requestId: string;
  },
): Promise<DesfechoDaConexao> {
  const token = input.token.trim();
  if (!token) return { ok: false, reason: "Enter the bot token.", status: 422 };

  let bot: TelegramBotInfo;
  try {
    bot = await telegramGetMe(token);
  } catch (err) {
    const detail = err instanceof Error ? err.message : "";
    if (/\b401\b/.test(detail)) {
      return { ok: false, reason: "Telegram refused this token. Check the token from @BotFather.", status: 422 };
    }
    return { ok: false, reason: "Couldn't reach Telegram. Try again.", status: 502 };
  }

  let inUsage: boolean;
  try {
    inUsage = await roboLigadoEmOutraConexao(admin, bot.id, input.existente?.id ?? null);
  } catch {
    return { ok: false, reason: "Couldn't check the bot right now. Try again.", status: 503 };
  }
  if (inUsage) {
    return {
      ok: false,
      reason: "This bot is already connected on another account. Disconnect it there first, or create another bot on @BotFather.",
      status: 409,
    };
  }

  const tokenEncrypted = await encryptWebhookSecret(admin, token);
  const secretToken = novoSegredoDoWebhook();
  const secretEncrypted = await encryptWebhookSecret(admin, secretToken);
  if (!tokenEncrypted || !secretEncrypted) {
    return { ok: false, reason: "Encryption unavailable on this installation — the key wasn't saved.", status: 422 };
  }

  const webhookPathToken = input.existente?.webhookPathToken ?? novoTokenDeCaminho();
  const webhookUrl = `${input.webhookUrlBase}/api/v1/webhooks/channel/${webhookPathToken}`;

  try {
    await registrarWebhookDoBot(token, webhookUrl, secretToken);
  } catch (err) {
    const detailLocal = err instanceof Error ? err.message : "";
    return { ok: false, reason: `Telegram refused the webhook URL. ${detailLocal}`.trim(), status: 502 };
  }

  const displayName =
    input.existente?.displayName ||
    bot.firstName ||
    (bot.username ? `@${bot.username}` : ROTULO_DO_CANAL);

  const { error, channelSessionId } = await salvarSessaoDoRobo(admin, {
    organizationId: input.organizationId,
    existente: input.existente,
    botId: bot.id,
    tokenEncrypted,
    secretTokenEncrypted: secretEncrypted,
    webhookPathToken,
    displayName,
    userId: input.userId,
    requestId: input.requestId,
  });
  if (error || !channelSessionId) {
    return { ok: false, reason: error ?? "Couldn't save the connection.", status: 500 };
  }

  return { ok: true, bot, channelSessionId, webhookUrl };
}

export async function desligarRoboNoFornecedor(
  admin: SupabaseClient,
  organizationId: string,
  channelSessionId: string,
): Promise<"desfeito" | "sem_credencial"> {
  const { data, error } = await admin
    .from("channel_sessions")
    .select("telegram_token_encrypted")
    .eq("organization_id", organizationId)
    .eq("id", channelSessionId)
    .maybeSingle();
  if (error) throw new Error(`telegram_session_lookup_failed: ${error.message}`);
  const encrypted = (data as { telegram_token_encrypted?: string | null } | null)?.telegram_token_encrypted;
  const token = encrypted ? await decryptWebhookSecret(admin, encrypted) : null;
  if (!token) return "sem_credencial";
  await telegramRequest<boolean>(token, "deleteWebhook", { drop_pending_updates: false });
  return "desfeito";
}
