import type { SupabaseClient } from "@supabase/supabase-js";
import { randomBytes } from "node:crypto";

import { outputBranding } from "@/lib/branding/exit";
import { readPlanLimit, limitMessage } from "@/lib/billing/limits";
import type { Idioma } from "@/lib/i18n/idiomas";
import { encryptWebhookSecret } from "@/lib/webhooks/secrets";

import { CHANNEL_PROVIDER_WACALLS } from "./capabilities";
import {
  PARTNER_CHANNEL_LABEL,
  findPartnerSession,
  registerWithInstallationWebhook,
  savePartnerSession,
  currentWebhookSecret,
  type PartnerSession,
} from "./connect";
import { issueCallbackState, verifyCallbackState } from "./return-state";
import {
  PROVIDER_ID,
  connectedAccountInProfile,
  ensureProfile,
  callbackReason,
  connectionPageUrl,
  profileWhatsApp,
  type ConnectedAccount,
} from "./zernio/connection-through-installation";
import { installationKey } from "./zernio/credentials";

export class OneClickConnectionError extends Error {
  constructor(
    message: string,
    public status = 422,
    public code = "invalid_request",
    public details?: Record<string, unknown>,
  ) {
    super(message);
  }
}

export async function oneClickAvailable(): Promise<boolean> {
  return (await installationKey()) !== null;
}

export interface ConnectionContext {
  organizationId: string;
  organizationNome: string;
  userId: string;
  idioma: Idioma;
  segredo: string;
  agora: Date;
  publicBase: string;
}

export interface CompletedConnection {
  channelSessionId: string;
  phoneNumber: string | null;
  displayName: string;
  webhookRegistrado: boolean;
}

async function installationBrandForProvider(): Promise<string | null> {
  const brand = await outputBranding(null);
  return brand.origens.nome === "padrao" ? null : brand.nome;
}

async function keyOrRejection(): Promise<string> {
  const key = await installationKey();
  if (!key) {
    throw new OneClickConnectionError(
      "This installation doesn't have a provider account for one-click connection. Use your own key.",
      404,
      "not_found",
    );
  }
  return key;
}

async function checkSlotOfPlan(
  admin: SupabaseClient,
  ctx: ConnectionContext,
  existing: PartnerSession | null,
): Promise<void> {
  if (existing && !existing.archivedAt) return;
  const limit = await readPlanLimit(admin, ctx.organizationId, "canais");
  if (limit === null) return;
  const { count, error } = await admin
    .from("channel_sessions")
    .select("id", { count: "exact", head: true })
    .eq("organization_id", ctx.organizationId)
    .is("archived_at", null)
    .neq("provider", CHANNEL_PROVIDER_WACALLS);
  if (error) throw new Error(`plan slot not checked: ${error.message}`);
  if ((count ?? 0) >= limit) {
    throw new OneClickConnectionError(
      limitMessage("canais", limit, ctx.idioma),
      409,
      "plan_limit_reached",
      {
        recurso: "canais",
        limite: limit,
      },
    );
  }
}

function rejectIfHasKeyOwn(existingLocal: PartnerSession | null): void {
  if (existingLocal && !existingLocal.archivedAt && !existingLocal.pelaInstalacao) {
    throw new OneClickConnectionError(
      "This number was connected with the organization's own key. To connect through the installation, delete the current connection in Connections first.",
      409,
      "state_conflict",
    );
  }
}

async function saveConnection(
  admin: SupabaseClient,
  ctx: ConnectionContext,
  keyLocal: string,
  profileId: string,
  account: ConnectedAccount,
  existingLocal2: PartnerSession | null,
): Promise<CompletedConnection> {
  const token = existingLocal2?.webhookPathToken ?? randomBytes(16).toString("hex");
  const secretCurrent = existingLocal2
    ? await currentWebhookSecret(admin, ctx.organizationId, existingLocal2.id)
    : null;
  const secret = secretCurrent ?? randomBytes(32).toString("hex");
  const secretEncrypted = await encryptWebhookSecret(admin, secret);
  if (!secretEncrypted) {
    throw new OneClickConnectionError(
      "encryption unavailable in this installation — the connection wasn't saved",
    );
  }
  const displayName = existingLocal2?.displayName || account.nome || PARTNER_CHANNEL_LABEL;
  const { error, id } = await savePartnerSession(admin, {
    organizationId: ctx.organizationId,
    existingId: existingLocal2?.id ?? null,
    accountId: account.accountId,
    credencial: { tipo: "instalacao", profileId },
    webhookPathToken: token,
    webhookSecretEncrypted: secretEncrypted,
    phoneNumber: account.telefone,
    displayName,
  });
  if (error || !id) throw new Error(error ?? "the session wasn't saved");
  const brandLocal = await installationBrandForProvider();
  const webhookId = await registerWithInstallationWebhook(admin, {
    organizationId: ctx.organizationId,
    sessionId: id,
    apiKey: keyLocal,
    publicBase: ctx.publicBase,
    nome: `${brandLocal ?? "CRM"} · one click`,
    legado: existingLocal2?.pelaInstalacao ? existingLocal2.webhookId : null,
  });
  return {
    channelSessionId: id,
    phoneNumber: account.telefone,
    displayName,
    webhookRegistrado: webhookId !== null,
  };
}

export type ConnectionStart =
  { tipo: "pagina"; url: string } | ({ tipo: "concluida" } & CompletedConnection);

export async function startOneClickConnection(
  admin: SupabaseClient,
  ctx: ConnectionContext,
  options: { coexistencia: boolean; marca: string; cor: string | null },
): Promise<ConnectionStart> {
  const keyLocal2 = await keyOrRejection();
  const existingLocal3 = await findPartnerSession(admin, ctx.organizationId);
  rejectIfHasKeyOwn(existingLocal3);
  await checkSlotOfPlan(admin, ctx, existingLocal3);
  const profileId = await ensureProfile(keyLocal2, {
    id: ctx.organizationId,
    nome: ctx.organizationNome,
    marca: await installationBrandForProvider(),
    perfilGravado: existingLocal3?.profileId ?? null,
  });
  const alreadyInProfile = await profileWhatsApp(keyLocal2, profileId);
  if (alreadyInProfile) {
    return {
      tipo: "concluida",
      ...(await saveConnection(admin, ctx, keyLocal2, profileId, alreadyInProfile, existingLocal3)),
    };
  }
  const state = issueCallbackState(
    { organizationId: ctx.organizationId, userId: ctx.userId, profileId },
    { segredo: ctx.segredo, agora: ctx.agora },
  );
  const url = await connectionPageUrl(keyLocal2, {
    profileId,
    redirectUrl: `${ctx.publicBase}/auth/partner-return/${state}`,
    coexistencia: options.coexistencia,
    marca: options.marca,
    cor: options.cor,
    idioma: ctx.idioma,
  });
  return { tipo: "pagina", url };
}

export interface ConnectionCallback {
  estado: string;
  accountId?: string;
  profileId?: string;
  erro?: string;
}

export async function completeOneClickConnection(
  admin: SupabaseClient,
  ctx: ConnectionContext,
  returnLocal: ConnectionCallback,
): Promise<CompletedConnection> {
  const stateLocal = verifyCallbackState(returnLocal.estado, { segredo: ctx.segredo, agora: ctx.agora });
  if (!stateLocal || stateLocal.organizationId !== ctx.organizationId) {
    throw new OneClickConnectionError(
      "This connection callback isn't valid or has expired. Connect again.",
      400,
    );
  }
  if (returnLocal.erro) throw new OneClickConnectionError(callbackReason(returnLocal.erro), 422);
  if (
    !returnLocal.accountId ||
    !PROVIDER_ID.test(returnLocal.accountId) ||
    returnLocal.profileId !== stateLocal.profileId
  ) {
    throw new OneClickConnectionError(
      "This connection callback isn't valid or has expired. Connect again.",
      400,
    );
  }
  const keyLocal3 = await keyOrRejection();
  const accountLocal = await connectedAccountInProfile(keyLocal3, stateLocal.profileId, returnLocal.accountId);
  if (!accountLocal) {
    throw new OneClickConnectionError(
      "The provider didn't confirm this number on the organization's profile. Connect again.",
    );
  }
  const existingLocal4 = await findPartnerSession(admin, ctx.organizationId);
  rejectIfHasKeyOwn(existingLocal4);
  return saveConnection(admin, ctx, keyLocal3, stateLocal.profileId, accountLocal, existingLocal4);
}
