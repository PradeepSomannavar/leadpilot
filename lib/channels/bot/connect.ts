/** Conexão do bot do Telegram — do lado de dentro do seam (issue #3440, T1). */
import { randomBytes } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";

import { metadataInicialDoCanal } from "@/lib/ai/elegibilidade/pre-go-live";
import { decryptWebhookSecret, encryptWebhookSecret } from "@/lib/webhooks/secrets";

import { CHANNEL_PROVIDER_TELEGRAM } from "../capabilities";
import { reactivateChannelSession } from "../reactivate";
import { telegramGetMe, telegramRequest, type TelegramBotInfo } from "./credentials";

/** Como o canal se chama PARA O USUÁRIO (o nome comercial é dado, não escolha da tela). */
export const ROTULO_DO_CANAL = "Telegram";

export const TELEGRAM_CHANNEL_PROVIDER = CHANNEL_PROVIDER_TELEGRAM;

/** O mesmo valor com nome neutro, para quem mora fora de `lib/channels/` (`lint:channels`). */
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

const COLUNAS =
  "id, telegram_bot_id, display_name, status, webhook_path_token, telegram_token_encrypted, webhook_secret_encrypted, archived_at";

function toSessao(row: Record<string, unknown> | null): TelegramSession | null {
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

/**
 * A sessão deste canal na organização — a ATIVA primeiro. Reconectar por cima de
 * uma arquivada precisa trazer a linha de volta, não criar outra ao lado.
 */
export async function acharSessaoDoRobo(
  admin: SupabaseClient,
  organizationId: string,
): Promise<TelegramSession | null> {
  const { data, error } = await admin
    .from("channel_sessions")
    .select(COLUNAS)
    .eq("organization_id", organizationId)
    .eq("provider", TELEGRAM_CHANNEL_PROVIDER)
    .order("archived_at", { ascending: true, nullsFirst: true })
    .order("created_at", { ascending: false })
    .limit(1);
  if (error) throw new Error(`telegram_session_lookup_failed: ${error.message}`);
  return toSessao((data as Record<string, unknown>[] | null)?.[0] ?? null);
}

/** O `secret_token` que o Telegram devolve em todo update. */
export function novoSegredoDoWebhook(): string {
  return randomBytes(32).toString("hex");
}

/** O token do caminho neutro do webhook (`/api/v1/webhooks/channel/<token>`). */
export function novoTokenDeCaminho(): string {
  return randomBytes(24).toString("hex");
}

/** Registra a URL de entrega no Telegram. */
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

/** O robô já atende por OUTRA conexão ativa — desta ou de outra organização? */
export async function roboLigadoEmOutraConexao(
  admin: SupabaseClient,
  botId: string,
  sessaoPropria: string | null,
): Promise<boolean> {
  let q = admin
    .from("channel_sessions")
    .select("id")
    .eq("provider", TELEGRAM_CHANNEL_PROVIDER)
    .eq("telegram_bot_id", botId)
    .is("archived_at", null);
  if (sessaoPropria) q = q.neq("id", sessaoPropria);
  const { data, error } = await q.limit(1);
  if (error) throw new Error(`telegram_bot_lookup_failed: ${error.message}`);
  return ((data as unknown[] | null) ?? []).length > 0;
}

/** Grava (ou ressuscita) a sessão com o token recém-validado. */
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
  const linha = {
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
    // Reconectar é RESSUSCITAR: o mesmo update devolve credencial e linha à
    // vida, e a auditoria da volta sai de `reactivateChannelSession`.
    const r = await reactivateChannelSession(
      admin,
      {
        organizationId: input.organizationId,
        channelSessionId: input.existente.id,
        archivedAt: input.existente.archivedAt,
      },
      linha,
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
    .insert({ ...linha, metadata: metadataInicialDoCanal() })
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

/**
 * O gesto inteiro: confere o token, inventa os dois segredos, registra a URL no
 * Telegram e só então grava a sessão.
 */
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
    const detalhe = err instanceof Error ? err.message : "";
    // 401 é o token inválido/revogado — o único desfecho em que trocar o token
    // resolve.
    if (/\b401\b/.test(detalhe)) {
      return { ok: false, reason: "Telegram refused this token. Check the token from @BotFather.", status: 422 };
    }
    return { ok: false, reason: "Couldn't reach Telegram. Try again.", status: 502 };
  }

  let emUso: boolean;
  try {
    emUso = await roboLigadoEmOutraConexao(admin, bot.id, input.existente?.id ?? null);
  } catch {
    return { ok: false, reason: "Couldn't check the bot right now. Try again.", status: 503 };
  }
  if (emUso) {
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
    // Sem a cifra, gravar o token em claro seria pior que recusar.
    return { ok: false, reason: "Encryption unavailable on this installation — the key wasn't saved.", status: 422 };
  }

  // O token do caminho é reaproveitado quando já existe: a URL já pode estar
  // configurada em outro lugar, e trocá-la a cada reconexão renomearia o canal …
  const webhookPathToken = input.existente?.webhookPathToken ?? novoTokenDeCaminho();
  const webhookUrl = `${input.webhookUrlBase}/api/v1/webhooks/channel/${webhookPathToken}`;

  try {
    await registrarWebhookDoBot(token, webhookUrl, secretToken);
  } catch (err) {
    const detalhe = err instanceof Error ? err.message : "";
    return { ok: false, reason: `Telegram refused the webhook URL. ${detalhe}`.trim(), status: 502 };
  }

  // O nome do robô batiza a conexão; depois dela o nome é do operador
  // (Renomear), e salvar o token de novo não o apaga.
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

/** Desfaz no fornecedor o que a conexão fez: apaga o webhook do robô. */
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
  const cifrado = (data as { telegram_token_encrypted?: string | null } | null)?.telegram_token_encrypted;
  const token = cifrado ? await decryptWebhookSecret(admin, cifrado) : null;
  if (!token) return "sem_credencial";
  // `drop_pending_updates: false`: o que ficou na fila do fornecedor volta a ser
  // entregue se a empresa reconectar o mesmo robô.
  await telegramRequest<boolean>(token, "deleteWebhook", { drop_pending_updates: false });
  return "desfeito";
}
