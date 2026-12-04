import type { SupabaseClient } from "@supabase/supabase-js";
import { logger } from "@/lib/logger";
import { metadataInicialDoCanal } from "@/lib/ai/elegibilidade/pre-go-live";

import { ARCHIVED_AT, queryTolerantToMissingArchived } from "./archived";
import { decryptWebhookSecret } from "@/lib/webhooks/secrets";
import { CHANNEL_PROVIDER_ZERNIO } from "./capabilities";
import { limparModelosDeOutraConta } from "./modelos-de-outra-conta";
import {
  apagarWebhook,
  contaEstaNoPerfil,
  desconectarConta,
  garantirWebhook,
} from "./zernio/conexao-pela-instalacao";
import { chaveDaInstalacao, zernioBaseUrl } from "./zernio/credentials";
import {
  CAMINHO_DA_ENTRADA_DA_INSTALACAO,
  idDoWebhookDaInstalacao,
  sincronizarWebhookDaInstalacao,
} from "./zernio/webhook-da-instalacao";
import type { ChannelProvider } from "./types";

export const PARTNER_CHANNEL_PROVIDER: ChannelProvider = CHANNEL_PROVIDER_ZERNIO;

export const PARTNER_CHANNEL_LABEL = "Zernio";

export function partnerEndpoint(): string {
  return zernioBaseUrl();
}

export interface PartnerCredentialsInput {
  accountId: string;
  apiKey: string;
}

export type PartnerValidation =
  | {
      ok: true;
      phoneNumber: string | null;
      displayName: string | null;
      qualityRating: string | null;
    }
  | { ok: false; reason: string };

export async function validatePartnerCredentials(
  input: PartnerCredentialsInput,
): Promise<PartnerValidation> {
  const accountId = input.accountId.trim();
  const apiKey = input.apiKey.trim();
  if (!accountId || !apiKey) return { ok: false, reason: "Enter the account and the key." };

  let res: Response;
  try {
    res = await fetch(`${zernioBaseUrl()}/v1/accounts`, {
      headers: { Authorization: `Bearer ${apiKey}` },
    });
  } catch {
    return { ok: false, reason: "Couldn't reach the provider. Try again." };
  }

  if (res.status === 401 || res.status === 403) {
    return { ok: false, reason: "Key refused by the provider." };
  }
  if (!res.ok) {
    return { ok: false, reason: `Provider responded ${res.status}.` };
  }

  const json = (await res.json().catch(() => null)) as {
    accounts?: Record<string, unknown>[];
  } | null;
  const accountsLocal = Array.isArray(json?.accounts) ? json.accounts : [];
  const account = accountsLocal.find((c) => String(c._id ?? c.id) === accountId) ?? null;

  if (!account) {
    if (await appearsIdOfProfile(apiKey, accountId)) {
      return { ok: false, reason: "This id is a PROFILE's. The ACCOUNT's id goes here." };
    }
    if (accountsLocal.length === 0) {
      return {
        ok: false,
        reason: "The key doesn't list any account. Check the profile and the account in the provider's dashboard.",
      };
    }
    return {
      ok: false,
      reason: "Account out of this key's reach. Check that the account belongs to this key's profile.",
    };
  }

  if (account.platform !== "whatsapp") {
    return {
      ok: false,
      reason: `This account is for ${String(account.platform ?? "another network")}, not WhatsApp.`,
    };
  }

  const meta = (account.metadata ?? {}) as Record<string, unknown>;
  return {
    ok: true,
    phoneNumber: typeof meta.displayPhoneNumber === "string" ? meta.displayPhoneNumber : null,
    displayName: typeof account.displayName === "string" ? account.displayName : null,
    qualityRating: typeof meta.qualityRating === "string" ? meta.qualityRating : null,
  };
}

async function appearsIdOfProfile(apiKey: string, accountId: string): Promise<boolean> {
  try {
    const res = await fetch(`${zernioBaseUrl()}/v1/profiles`, {
      headers: { Authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) return false;
    const json = (await res.json().catch(() => null)) as {
      profiles?: Record<string, unknown>[];
    } | null;
    const profilesLocal = Array.isArray(json?.profiles) ? json.profiles : [];
    return profilesLocal.some((p) => String(p._id ?? p.id) === accountId);
  } catch {
    return false;
  }
}


export interface PartnerSession {
  id: string;
  accountId: string | null;
  phoneNumber: string | null;
  displayName: string | null;
  status: string | null;
  statusReason: string | null;
  webhookPathToken: string | null;
  hasApiKey: boolean;
  archivedAt: string | null;
  pelaInstalacao: boolean;
  profileId: string | null;
  webhookId: string | null;
}

const COLUMNS =
  "id, zernio_account_id, phone_number, display_name, status, status_reason, webhook_path_token, zernio_token_encrypted, zernio_credencial_da_instalacao, zernio_profile_id, zernio_webhook_id";

function toPartnerSession(row: Record<string, unknown> | null): PartnerSession | null {
  if (!row) return null;
  return {
    id: row.id as string,
    accountId: (row.zernio_account_id as string) ?? null,
    phoneNumber: (row.phone_number as string) ?? null,
    displayName: (row.display_name as string) ?? null,
    status: (row.status as string) ?? null,
    statusReason: (row.status_reason as string) ?? null,
    webhookPathToken: (row.webhook_path_token as string) ?? null,
    hasApiKey: !!row.zernio_token_encrypted,
    archivedAt: (row.archived_at as string) ?? null,
    pelaInstalacao: row.zernio_credencial_da_instalacao === true,
    profileId: (row.zernio_profile_id as string) ?? null,
    webhookId: (row.zernio_webhook_id as string) ?? null,
  };
}

export async function findPartnerSession(
  admin: SupabaseClient,
  organizationId: string,
): Promise<PartnerSession | null> {
  const search = (columns: string) =>
    admin
      .from("channel_sessions")
      .select(columns)
      .eq("organization_id", organizationId)
      .eq("provider", PARTNER_CHANNEL_PROVIDER)
      .maybeSingle();

  const { data } = await queryTolerantToMissingArchived(
    () => search(`${COLUMNS}, ${ARCHIVED_AT}`),
    () => search(COLUMNS),
  );
  return toPartnerSession(data as Record<string, unknown> | null);
}

export async function savePartnerSession(
  admin: SupabaseClient,
  input: {
    organizationId: string;
    existingId: string | null;
    accountId: string;
    credencial: { tipo: "propria"; apiKeyEncrypted: string } | { tipo: "instalacao"; profileId: string };
    webhookPathToken: string;
    webhookSecretEncrypted: string;
    phoneNumber: string | null;
    displayName: string;
  },
): Promise<{ error: string | null; id: string | null }> {
  const byInstallation = input.credencial.tipo === "instalacao";
  const rowLocal = {
    organization_id: input.organizationId,
    provider: PARTNER_CHANNEL_PROVIDER,
    zernio_account_id: input.accountId,
    zernio_token_encrypted: input.credencial.tipo === "propria" ? input.credencial.apiKeyEncrypted : null,
    zernio_credencial_da_instalacao: byInstallation,
    zernio_profile_id: input.credencial.tipo === "instalacao" ? input.credencial.profileId : null,
    zernio_webhook_id: null,
    webhook_path_token: input.webhookPathToken,
    webhook_secret_encrypted: input.webhookSecretEncrypted,
    phone_number: input.phoneNumber,
    display_name: input.displayName,
    status: "WORKING",
    archived_at: null,
  };

  if (input.existingId) {
    const { error } = await admin
      .from("channel_sessions")
      .update(rowLocal)
      .eq("id", input.existingId)
      .eq("organization_id", input.organizationId);
    if (error) return { error: error.message, id: null };

    await limparModelosDeOutraConta(admin, {
      organizationId: input.organizationId,
      sessionId: input.existingId,
      accountId: input.accountId,
    });
    return { error: null, id: input.existingId };
  }
  const { data, error } = await admin
    .from("channel_sessions")
    .insert({ ...rowLocal, metadata: metadataInicialDoCanal() })
    .select("id")
    .single();
  return { error: error?.message ?? null, id: (data as { id: string } | null)?.id ?? null };
}

export async function segredoAtualDoWebhook(
  admin: SupabaseClient,
  organizationId: string,
  sessionId: string,
): Promise<string | null> {
  const { data, error } = await admin
    .from("channel_sessions")
    .select("webhook_secret_encrypted")
    .eq("organization_id", organizationId)
    .eq("id", sessionId)
    .maybeSingle();
  const encrypted = (data as { webhook_secret_encrypted?: string } | null)?.webhook_secret_encrypted;
  if (error || !encrypted) return null;
  return decryptWebhookSecret(admin, encrypted);
}

export async function registrarWebhookDoNumero(
  admin: SupabaseClient,
  input: {
    organizationId: string;
    sessionId: string;
    apiKey: string;
    accountId: string;
    url: string;
    segredo: string;
    segredoNovo: boolean;
  },
): Promise<string | null> {
  try {
    const webhookId = await garantirWebhook(input.apiKey, {
      url: input.url,
      segredo: input.segredo,
      segredoNovo: input.segredoNovo,
      accountId: input.accountId,
      nome: `CRM WhatsApp ${input.accountId.slice(-8)}`,
    });
    const { error } = await admin
      .from("channel_sessions")
      .update({ zernio_webhook_id: webhookId })
      .eq("organization_id", input.organizationId)
      .eq("id", input.sessionId);
    if (error) throw new Error(error.message);
    return webhookId;
  } catch (errorLocal) {
    logger.warn("[channels.connect] webhook do número não registrado no provedor", {
      session_id: input.sessionId,
      detail: errorLocal instanceof Error ? errorLocal.message : String(errorLocal),
    });
    return null;
  }
}

export async function registrarNoWebhookDaInstalacao(
  admin: SupabaseClient,
  input: {
    organizationId: string;
    sessionId: string;
    apiKey: string;
    publicBase: string;
    nome: string;
    legado: string | null;
  },
): Promise<string | null> {
  try {
    const webhookId = await sincronizarWebhookDaInstalacao(admin, input.apiKey, {
      url: `${input.publicBase}${CAMINHO_DA_ENTRADA_DA_INSTALACAO}`,
      nome: input.nome,
    });
    if (!webhookId) throw new Error("the installation's webhook was left without the connection");
    if (input.legado && input.legado !== webhookId) {
      await apagarWebhook(input.apiKey, input.legado).catch((errorLocal2: unknown) =>
        logger.warn("[channels.connect] assinatura antiga do número não apagada", {
          session_id: input.sessionId,
          detail: errorLocal2 instanceof Error ? errorLocal2.message : String(errorLocal2),
        }),
      );
    }
    const { error } = await admin
      .from("channel_sessions")
      .update({ zernio_webhook_id: webhookId })
      .eq("organization_id", input.organizationId)
      .eq("id", input.sessionId);
    if (error) throw new Error(error.message);
    return webhookId;
  } catch (errorLocal3) {
    logger.warn("[channels.connect] conexão fora do webhook da instalação", {
      session_id: input.sessionId,
      detail: errorLocal3 instanceof Error ? errorLocal3.message : String(errorLocal3),
    });
    return null;
  }
}

export async function desfazerNoProvedor(
  admin: SupabaseClient,
  organizationId: string,
  sessionId: string,
): Promise<"desfeito" | "nada_a_desfazer" | "sem_credencial"> {
  const { data, error } = await admin
    .from("channel_sessions")
    .select(
      "zernio_account_id, zernio_token_encrypted, zernio_credencial_da_instalacao, zernio_webhook_id, zernio_profile_id",
    )
    .eq("organization_id", organizationId)
    .eq("id", sessionId)
    .maybeSingle();
  if (error) throw new Error(`session not read: ${error.message}`);
  const rowLocal2 = data as {
    zernio_account_id: string | null;
    zernio_token_encrypted: string | null;
    zernio_credencial_da_instalacao: boolean | null;
    zernio_webhook_id: string | null;
    zernio_profile_id: string | null;
  } | null;
  if (!rowLocal2) return "nada_a_desfazer";
  const byInstallationLocal = rowLocal2.zernio_credencial_da_instalacao === true;
  if (!rowLocal2.zernio_webhook_id && !byInstallationLocal) return "nada_a_desfazer";
  const key = byInstallationLocal
    ? await chaveDaInstalacao()
    : rowLocal2.zernio_token_encrypted
      ? await decryptWebhookSecret(admin, rowLocal2.zernio_token_encrypted)
      : null;
  if (!key) return "sem_credencial";
  if (!byInstallationLocal) {
    if (rowLocal2.zernio_webhook_id) await apagarWebhook(key, rowLocal2.zernio_webhook_id);
    return "desfeito";
  }
  const accountLocal = rowLocal2.zernio_account_id;
  const profile = rowLocal2.zernio_profile_id;
  if (accountLocal && profile && (await contaEstaNoPerfil(key, profile, accountLocal))) {
    const shared = await idDoWebhookDaInstalacao();
    if (rowLocal2.zernio_webhook_id && rowLocal2.zernio_webhook_id !== shared) {
      await apagarWebhook(key, rowLocal2.zernio_webhook_id);
    }
    await desconectarConta(key, accountLocal);
  } else if (accountLocal) {
    logger.warn("[channels.connect] conta fora do perfil da organização: nada desconectado no provedor", {
      session_id: sessionId,
      organization_id: organizationId,
    });
  }
  await sincronizarWebhookDaInstalacao(admin, key, { nome: "", excluirSessao: sessionId });
  return "desfeito";
}
