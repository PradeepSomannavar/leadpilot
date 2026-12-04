import type { SupabaseClient } from "@supabase/supabase-js";
import { randomBytes } from "node:crypto";

import { marcaDaSaida } from "@/lib/branding/saida";
import { lerLimiteDoPlano, mensagemDoLimite } from "@/lib/cobranca/limites";
import type { Idioma } from "@/lib/i18n/idiomas";
import { encryptWebhookSecret } from "@/lib/webhooks/secrets";

import { CHANNEL_PROVIDER_WACALLS } from "./capabilities";
import {
  PARTNER_CHANNEL_LABEL,
  findPartnerSession,
  registrarNoWebhookDaInstalacao,
  savePartnerSession,
  segredoAtualDoWebhook,
  type PartnerSession,
} from "./connect";
import { emitirEstadoDaVolta, verificarEstadoDaVolta } from "./estado-da-volta";
import {
  ID_DO_PROVEDOR,
  contaConectadaNoPerfil,
  garantirPerfil,
  motivoDaVolta,
  urlDaPaginaDeConexao,
  whatsappDoPerfil,
  type ContaConectada,
} from "./zernio/conexao-pela-instalacao";
import { chaveDaInstalacao } from "./zernio/credentials";

export class ErroDaConexaoUmClique extends Error {
  constructor(
    message: string,
    public status = 422,
    public code = "invalid_request",
    public details?: Record<string, unknown>,
  ) {
    super(message);
  }
}

export async function umCliqueDisponivel(): Promise<boolean> {
  return (await chaveDaInstalacao()) !== null;
}

export interface ContextoDaConexao {
  organizationId: string;
  organizationNome: string;
  userId: string;
  idioma: Idioma;
  segredo: string;
  agora: Date;
  publicBase: string;
}

export interface ConexaoConcluida {
  channelSessionId: string;
  phoneNumber: string | null;
  displayName: string;
  webhookRegistrado: boolean;
}

async function installationBrandForProvider(): Promise<string | null> {
  const brand = await marcaDaSaida(null);
  return brand.origens.nome === "padrao" ? null : brand.nome;
}

async function keyOrRejection(): Promise<string> {
  const key = await chaveDaInstalacao();
  if (!key) {
    throw new ErroDaConexaoUmClique(
      "This installation doesn't have a provider account for one-click connection. Use your own key.",
      404,
      "not_found",
    );
  }
  return key;
}

async function checkSlotOfPlan(
  admin: SupabaseClient,
  ctx: ContextoDaConexao,
  existing: PartnerSession | null,
): Promise<void> {
  if (existing && !existing.archivedAt) return;
  const limit = await lerLimiteDoPlano(admin, ctx.organizationId, "canais");
  if (limit === null) return;
  const { count, error } = await admin
    .from("channel_sessions")
    .select("id", { count: "exact", head: true })
    .eq("organization_id", ctx.organizationId)
    .is("archived_at", null)
    .neq("provider", CHANNEL_PROVIDER_WACALLS);
  if (error) throw new Error(`plan slot not checked: ${error.message}`);
  if ((count ?? 0) >= limit) {
    throw new ErroDaConexaoUmClique(
      mensagemDoLimite("canais", limit, ctx.idioma),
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
    throw new ErroDaConexaoUmClique(
      "This number was connected with the organization's own key. To connect through the installation, delete the current connection in Connections first.",
      409,
      "state_conflict",
    );
  }
}

async function saveConnection(
  admin: SupabaseClient,
  ctx: ContextoDaConexao,
  keyLocal: string,
  profileId: string,
  account: ContaConectada,
  existingLocal2: PartnerSession | null,
): Promise<ConexaoConcluida> {
  const token = existingLocal2?.webhookPathToken ?? randomBytes(16).toString("hex");
  const secretCurrent = existingLocal2
    ? await segredoAtualDoWebhook(admin, ctx.organizationId, existingLocal2.id)
    : null;
  const secret = secretCurrent ?? randomBytes(32).toString("hex");
  const secretEncrypted = await encryptWebhookSecret(admin, secret);
  if (!secretEncrypted) {
    throw new ErroDaConexaoUmClique(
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
  const webhookId = await registrarNoWebhookDaInstalacao(admin, {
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

export type InicioDaConexao =
  { tipo: "pagina"; url: string } | ({ tipo: "concluida" } & ConexaoConcluida);

export async function iniciarConexaoUmClique(
  admin: SupabaseClient,
  ctx: ContextoDaConexao,
  options: { coexistencia: boolean; marca: string; cor: string | null },
): Promise<InicioDaConexao> {
  const keyLocal2 = await keyOrRejection();
  const existingLocal3 = await findPartnerSession(admin, ctx.organizationId);
  rejectIfHasKeyOwn(existingLocal3);
  await checkSlotOfPlan(admin, ctx, existingLocal3);
  const profileId = await garantirPerfil(keyLocal2, {
    id: ctx.organizationId,
    nome: ctx.organizationNome,
    marca: await installationBrandForProvider(),
    perfilGravado: existingLocal3?.profileId ?? null,
  });
  const alreadyInProfile = await whatsappDoPerfil(keyLocal2, profileId);
  if (alreadyInProfile) {
    return {
      tipo: "concluida",
      ...(await saveConnection(admin, ctx, keyLocal2, profileId, alreadyInProfile, existingLocal3)),
    };
  }
  const state = emitirEstadoDaVolta(
    { organizationId: ctx.organizationId, userId: ctx.userId, profileId },
    { segredo: ctx.segredo, agora: ctx.agora },
  );
  const url = await urlDaPaginaDeConexao(keyLocal2, {
    profileId,
    redirectUrl: `${ctx.publicBase}/auth/partner-return/${state}`,
    coexistencia: options.coexistencia,
    marca: options.marca,
    cor: options.cor,
    idioma: ctx.idioma,
  });
  return { tipo: "pagina", url };
}

export interface VoltaDaConexao {
  estado: string;
  accountId?: string;
  profileId?: string;
  erro?: string;
}

export async function concluirConexaoUmClique(
  admin: SupabaseClient,
  ctx: ContextoDaConexao,
  returnLocal: VoltaDaConexao,
): Promise<ConexaoConcluida> {
  const stateLocal = verificarEstadoDaVolta(returnLocal.estado, { segredo: ctx.segredo, agora: ctx.agora });
  if (!stateLocal || stateLocal.organizationId !== ctx.organizationId) {
    throw new ErroDaConexaoUmClique(
      "This connection callback isn't valid or has expired. Connect again.",
      400,
    );
  }
  if (returnLocal.erro) throw new ErroDaConexaoUmClique(motivoDaVolta(returnLocal.erro), 422);
  if (
    !returnLocal.accountId ||
    !ID_DO_PROVEDOR.test(returnLocal.accountId) ||
    returnLocal.profileId !== stateLocal.profileId
  ) {
    throw new ErroDaConexaoUmClique(
      "This connection callback isn't valid or has expired. Connect again.",
      400,
    );
  }
  const keyLocal3 = await keyOrRejection();
  const accountLocal = await contaConectadaNoPerfil(keyLocal3, stateLocal.profileId, returnLocal.accountId);
  if (!accountLocal) {
    throw new ErroDaConexaoUmClique(
      "The provider didn't confirm this number on the organization's profile. Connect again.",
    );
  }
  const existingLocal4 = await findPartnerSession(admin, ctx.organizationId);
  rejectIfHasKeyOwn(existingLocal4);
  return saveConnection(admin, ctx, keyLocal3, stateLocal.profileId, accountLocal, existingLocal4);
}
