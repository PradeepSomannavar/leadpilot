import type { SupabaseClient } from "@supabase/supabase-js";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { encryptWebhookSecret, decryptWebhookSecret } from "@/lib/webhooks/secrets";
import { metadataInicialDoCanal } from "@/lib/ai/elegibilidade/pre-go-live";
import { lerLimiteEstourado } from "@/lib/cobranca/limites";
import { fecharAvisoDePausaDoCanalArquivado } from "@/lib/channels/central-de-pausa";
import { resolverSaudeDaConexaoRemovida } from "@/lib/channels/health";
import { logger } from "@/lib/logger";
import { inboxSupported, SOCIAL_PROVIDER } from "./catalog";
import { listSocialAccounts, socialRequest, SocialError } from "./client";

export async function readSocialIntegration(db: SupabaseClient, org: string) {
  const { data, error } = await db
    .from("channel_integrations")
    .select("profile_id, credential_encrypted")
    .eq("organization_id", org)
    .maybeSingle();
  if (error) throw new SocialError("Couldn't read the integration.", 500);
  if (!data) return null;
  const key = await decryptWebhookSecret(db, data.credential_encrypted as string);
  if (!key)
    throw new SocialError(
      "The credential couldn't be opened. Set up the integration again.",
      422,
    );
  return { profileId: data.profile_id as string, key };
}
export async function configureSocialIntegration(
  db: SupabaseClient,
  org: string,
  key: string,
  profileId: string,
) {
  const profiles = z
    .object({ profiles: z.array(z.object({ _id: z.string() })) })
    .parse(await socialRequest(key, "profiles"));
  if (!profiles.profiles.some((p) => p._id === profileId))
    throw new SocialError("Profile not found for this key.", 422);
  const { data: existing, error: readError } = await db
    .from("channel_integrations")
    .select("profile_id")
    .eq("organization_id", org)
    .maybeSingle();
  if (readError) throw new SocialError("Couldn't read the current settings.", 500);
  if (existing && existing.profile_id !== profileId)
    throw new SocialError(
      "This CRM is already linked to another profile. Keep the existing connections.",
      409,
    );
  const encrypted = await encryptWebhookSecret(db, key);
  if (!encrypted) throw new SocialError("Encryption unavailable; the key wasn't saved.", 422);
  const { error } = await db.from("channel_integrations").upsert({
    organization_id: org,
    profile_id: profileId,
    credential_encrypted: encrypted,
    updated_at: new Date().toISOString(),
  });
  if (error) throw new SocialError("Couldn't save the integration.", 500);
  const { error: channelError } = await db
    .from("channel_sessions")
    .update({ zernio_token_encrypted: encrypted })
    .eq("organization_id", org)
    .eq("provider", SOCIAL_PROVIDER);
  if (channelError)
    throw new SocialError(
      "Credential saved; couldn't update the channels. Save again.",
      500,
    );
}
export async function desvincularPerfilSocial(db: SupabaseClient, org: string) {
  const activeItems = await socialChannels(db, org);
  if (activeItems.length > 0)
    throw new SocialError(
      "There are active social channels. Archive or delete the channels before unlinking the profile.",
      409,
    );
  const { data: removed, error: deleteError } = await db
    .from("channel_integrations")
    .delete()
    .eq("organization_id", org)
    .select("organization_id")
    .maybeSingle();
  if (deleteError) throw new SocialError("Couldn't unlink the profile.", 500);
  if (!removed) throw new SocialError("No linked profile to unlink.", 404);
  let noticesClosed: "resolvido" | "sem_mudanca" | "falhou" = "sem_mudanca";
  try {
    const { data: sessions, error: sessionsError } = await db
      .from("channel_sessions")
      .select("id")
      .eq("organization_id", org)
      .eq("provider", SOCIAL_PROVIDER);
    if (sessionsError) throw sessionsError;
    let closed = false;
    for (const session of (sessions ?? []) as { id: string }[]) {
      const state = await resolverSaudeDaConexaoRemovida(db, {
        id: session.id,
        organization_id: org,
        status: "STOPPED",
      });
      if (state === "resolvido") closed = true;
    }
    if (closed) noticesClosed = "resolvido";
  } catch (err) {
    noticesClosed = "falhou";
    logger.warn("Falha ao fechar os avisos das conexões sociais desvinculadas", {
      organization_id: org,
      erro: err instanceof Error ? err.message : String(err),
    });
  }
  return { desvinculado: true as const, avisos_fechados: noticesClosed };
}
export async function socialChannels(db: SupabaseClient, org: string) {
  const { data, error } = await db
    .from("channel_sessions")
    .select("id, zernio_account_id, display_name, status, metadata, updated_at")
    .eq("organization_id", org)
    .eq("provider", SOCIAL_PROVIDER)
    .is("archived_at", null);
  if (error) throw new SocialError("Couldn't read the social channels.", 500);
  return (data ?? []).map((row) => ({
    id: row.id as string,
    updated_at: row.updated_at as string,
    accountId: row.zernio_account_id as string,
    display_name: row.display_name as string | null,
    status: row.status as string,
    metadata: row.metadata as Record<string, unknown>,
  }));
}
export async function connectSocialInbox(
  db: SupabaseClient,
  org: string,
  accountId: string,
  publicBase: string,
) {
  const integration = await readSocialIntegration(db, org);
  if (!integration) throw new SocialError("Set up the integration first.", 422);
  const accounts = await listSocialAccounts(integration.key, integration.profileId);
  const account = accounts.find((a) => a._id === accountId);
  if (!account || !account.isActive)
    throw new SocialError("Account missing or disconnected in this profile.", 422);
  if (!inboxSupported(account.platform))
    throw new SocialError("Support for this network isn't available in the CRM yet.", 422);
  const existing = (await socialChannels(db, org)).find((c) => c.accountId === accountId);
  if (existing?.metadata.social_webhook_id && existing.status === "WORKING")
    return { channel_id: existing.id, already_connected: true };
  let token = randomBytes(24).toString("hex");
  let secret = randomBytes(32).toString("hex");
  if (existing) {
    // A compare-and-swap lease prevents concurrent retries from creating two subscriptions.
    if (existing.status === "STARTING" && Date.now() - Date.parse(existing.updated_at) < 90_000)
      throw new SocialError(
        "The connection is still being set up. Wait and refresh the list.",
        409,
      );
    const { data: lease, error: leaseError } = await db
      .from("channel_sessions")
      .update({ status: "STARTING", updated_at: new Date().toISOString() })
      .eq("organization_id", org)
      .eq("id", existing.id)
      .eq("updated_at", existing.updated_at)
      .select("id")
      .maybeSingle();
    if (leaseError || !lease)
      throw new SocialError(
        "Another setup is in progress. Wait and refresh the list.",
        409,
      );
    const { data, error } = await db
      .from("channel_sessions")
      .select("webhook_path_token, webhook_secret_encrypted")
      .eq("organization_id", org)
      .eq("id", existing.id)
      .single();
    if (error || !data)
      throw new SocialError("Couldn't recover the pending connection.", 500);
    const savedSecret = await decryptWebhookSecret(db, data.webhook_secret_encrypted as string);
    if (!savedSecret || !data.webhook_path_token)
      throw new SocialError("We couldn't retrieve the connection's subscription.", 422);
    token = data.webhook_path_token as string;
    secret = savedSecret;
  }
  const keyEnc = await encryptWebhookSecret(db, integration.key);
  const secretEnc = await encryptWebhookSecret(db, secret);
  if (!keyEnc || !secretEnc) throw new SocialError("Encryption unavailable.", 422);
  const metadata = {
    ...(existing?.metadata ?? metadataInicialDoCanal()),
    social_platform: account.platform,
  };
  let channelId = existing?.id;
  if (!channelId) {
    const { data, error } = await db
      .from("channel_sessions")
      .insert({
        organization_id: org,
        provider: SOCIAL_PROVIDER,
        zernio_account_id: accountId,
        zernio_token_encrypted: keyEnc,
        webhook_secret_encrypted: secretEnc,
        webhook_path_token: token,
        display_name: `${account.platform} · ${account.username ?? account.displayName ?? accountId}`,
        status: "STARTING",
        metadata,
      })
      .select("id")
      .single();
    if (lerLimiteEstourado(error)) throw error;
    if (error || !data)
      throw new SocialError(
        "Couldn't create the channel. Refresh the list before trying again.",
        409,
      );
    channelId = data.id as string;
  }
  const webhookUrl = `${publicBase}/api/v1/webhooks/channel/${token}`;
  try {
    // Reconcile after a timeout: creating a second subscription duplicates every event.
    const list = z
      .object({
        webhooks: z.array(z.object({ _id: z.string(), url: z.string(), isActive: z.boolean() })),
      })
      .parse(await socialRequest(integration.key, "webhooks/settings"));
    const found = list.webhooks.find((w) => w.url === webhookUrl);
    if (found && !found.isActive)
      throw new SocialError(
        "The webhook was deactivated by the provider. Reactivate it after fixing the failure.",
        409,
      );
    const webhookId =
      found?._id ??
      z.object({ webhook: z.object({ _id: z.string() }) }).parse(
        await socialRequest(integration.key, "webhooks/settings", {
          name: `CRM ${account.platform} ${accountId.slice(-8)}`,
          url: webhookUrl,
          secret,
          events: [
            "message.received",
            "message.sent",
            "message.delivered",
            "message.read",
            "message.failed",
          ],
          isActive: true,
        }),
      ).webhook._id;
    const { error: updateError } = await db
      .from("channel_sessions")
      .update({ status: "WORKING", metadata: { ...metadata, social_webhook_id: webhookId } })
      .eq("organization_id", org)
      .eq("id", channelId);
    if (updateError)
      throw new SocialError("Webhook created; couldn't confirm the state in the CRM.", 500);
    return { channel_id: channelId, already_connected: !!existing };
  } catch (error) {
    await db
      .from("channel_sessions")
      .update({ status: "FAILED" })
      .eq("organization_id", org)
      .eq("id", channelId);
    throw error;
  }
}
export async function ressincronizarAssinaturaSocial(
  db: SupabaseClient,
  org: string,
  accountId: string,
  publicBase: string,
): Promise<{ channel_id: string; resynced: boolean }> {
  const integration = await readSocialIntegration(db, org);
  if (!integration) throw new SocialError("Set up the integration first.", 422);
  const channelLocal = (await socialChannels(db, org)).find((c) => c.accountId === accountId);
  if (!channelLocal) throw new SocialError("No social channel to resync.", 404);
  const { data, error } = await db
    .from("channel_sessions")
    .select("webhook_path_token")
    .eq("organization_id", org)
    .eq("id", channelLocal.id)
    .maybeSingle();
  if (error)
    throw new SocialError("We couldn't read the channel to resync the webhook.", 500);
  const token = data?.webhook_path_token;
  if (typeof token !== "string" || token.length === 0)
    throw new SocialError("We couldn't retrieve the connection's subscription.", 422);
  const pathLocal = `/api/v1/webhooks/channel/${token}`;
  const subscriptions = async () =>
    z
      .object({
        webhooks: z.array(z.object({ _id: z.string(), url: z.string(), isActive: z.boolean() })),
      })
      .parse(await socialRequest(integration.key, "webhooks/settings")).webhooks;
  const foundLocal = (await subscriptions()).find((w) => w.url.endsWith(pathLocal));
  if (!foundLocal) throw new SocialError("There's no webhook subscription to resync.", 422);
  const url = `${publicBase}${pathLocal}`;
  if (foundLocal.url === url) {
    if (!foundLocal.isActive)
      throw new SocialError(
        "The webhook was deactivated by the provider. Reactivate it after fixing the failure.",
        409,
      );
    return { channel_id: channelLocal.id, resynced: false };
  }
  await socialRequest(
    integration.key,
    "webhooks/settings",
    { webhookId: foundLocal._id, url, isActive: true },
    "PUT",
  );
  const reread = (await subscriptions()).find((w) => w._id === foundLocal._id);
  if (reread?.url !== url || !reread.isActive)
    throw new SocialError("The provider didn't confirm the new webhook address.", 502);
  return { channel_id: channelLocal.id, resynced: true };
}
/** 404 on a provider DELETE means a previous attempt already removed it; retries must converge. */
async function deleteAtProvider(key: string, path: string) {
  try {
    await socialRequest(key, path, undefined, "DELETE");
  } catch (error) {
    if (!(error instanceof SocialError && error.upstreamStatus === 404)) throw error;
  }
}
async function deleteSubscriptionWithoutId(
  db: SupabaseClient,
  org: string,
  channelId: string,
  key: string,
) {
  const { data, error } = await db
    .from("channel_sessions")
    .select("webhook_path_token")
    .eq("organization_id", org)
    .eq("id", channelId)
    .maybeSingle();
  if (error)
    throw new SocialError("Couldn't read the channel to reconcile the webhook.", 500);
  const token = data?.webhook_path_token;
  if (typeof token !== "string" || token.length === 0) return;
  const pathLocal2 = `/api/v1/webhooks/channel/${token}`;
  const listLocal = z
    .object({ webhooks: z.array(z.object({ _id: z.string(), url: z.string() })) })
    .parse(await socialRequest(key, "webhooks/settings"));
  const foundLocal2 = listLocal.webhooks.find((w) => w.url.endsWith(pathLocal2));
  if (!foundLocal2) return;
  await deleteAtProvider(key, `webhooks/settings?webhookId=${encodeURIComponent(foundLocal2._id)}`);
}
async function deleteSubscriptionOfChannel(
  db: SupabaseClient,
  org: string,
  channelId: string,
  key: string,
  webhookId: unknown,
) {
  if (typeof webhookId === "string" && webhookId.length > 0)
    await deleteAtProvider(key, `webhooks/settings?webhookId=${encodeURIComponent(webhookId)}`);
  else await deleteSubscriptionWithoutId(db, org, channelId, key);
}
export async function apagarAssinaturaSocial(
  db: SupabaseClient,
  org: string,
  channelId: string,
): Promise<"apagada" | "sem_integracao"> {
  const integration = await readSocialIntegration(db, org);
  if (!integration) return "sem_integracao";
  const { data: channel, error } = await db
    .from("channel_sessions")
    .select("metadata")
    .eq("organization_id", org)
    .eq("id", channelId)
    .maybeSingle();
  if (error)
    throw new SocialError("Couldn't read the channel to delete the webhook.", 500);
  await deleteSubscriptionOfChannel(
    db,
    org,
    channelId,
    integration.key,
    channel?.metadata?.social_webhook_id,
  );
  return "apagada";
}
/**
 * Stops the inbox for one account and, with `removeAccount`, disconnects it from the provider.
 * Provider calls run first:
 */
export async function disconnectSocialAccount(
  db: SupabaseClient,
  org: string,
  accountId: string,
  removeAccount: boolean,
) {
  const integration = await readSocialIntegration(db, org);
  if (!integration) throw new SocialError("Set up the integration first.", 422);
  const listed = (await listSocialAccounts(integration.key, integration.profileId)).some(
    (a) => a._id === accountId,
  );
  const channel = (await socialChannels(db, org)).find((c) => c.accountId === accountId);
  if (!listed && !channel) throw new SocialError("Account not found in this profile.", 404);
  if (channel)
    await deleteSubscriptionOfChannel(
      db,
      org,
      channel.id,
      integration.key,
      channel.metadata.social_webhook_id,
    );
  // Only accounts listed under this profile: the key may reach other profiles' accounts.
  if (removeAccount && listed)
    await deleteAtProvider(integration.key, `accounts/${encodeURIComponent(accountId)}`);
  if (!channel)
    return {
      channel_id: null,
      account_removed: removeAccount && listed,
      avisos_fechados: "sem_mudanca" as const,
    };
  const now = new Date().toISOString();
  const { error } = await db
    .from("channel_sessions")
    .update({
      archived_at: now,
      status: "STOPPED",
      last_status_change_at: now,
      // A late delivery to the old URL must not resolve this channel again.
      webhook_path_token: randomBytes(24).toString("hex"),
    })
    .eq("organization_id", org)
    .eq("id", channel.id);
  if (error) throw new SocialError("Couldn't archive the channel. Try again.", 500);
  // Best-effort: the channel is already out; an open health alert must not block that.
  // But the failure is not swallowed:
  let noticesClosedLocal: "resolvido" | "sem_mudanca" | "falhou";
  try {
    noticesClosedLocal = await resolverSaudeDaConexaoRemovida(db, {
      id: channel.id,
      organization_id: org,
      status: "STOPPED",
    });
  } catch (err) {
    noticesClosedLocal = "falhou";
    logger.warn("Falha ao fechar os avisos de saúde da conexão social removida", {
      channel_session_id: channel.id,
      organization_id: org,
      erro: err instanceof Error ? err.message : String(err),
    });
  }
  await fecharAvisoDePausaDoCanalArquivado(db, { id: channel.id, organization_id: org });
  return {
    channel_id: channel.id,
    account_removed: removeAccount && listed,
    avisos_fechados: noticesClosedLocal,
  };
}
