
import { byteaToBuffer, decryptKey } from "@/lib/crypto/aes_gcm";
import { saveLoginCredential, rotateCredential } from "@/lib/ai/credentials/guardar";
import { isModuleEnabled } from "@/lib/installation/modulos";
import { SUBSCRIPTION_PROVIDER } from "@/lib/ai/points/provedores";
import {
  renewalRejectionDetail,
  needsRefresh,
  nextRenewalAt,
  renewIfDue,
} from "@/lib/ai/points/renovacao-da-assinatura";
import { logger } from "@/lib/logger";
import { closeSubscriptionNotice } from "@/lib/ai/credentials/aviso-da-assinatura";
import { renewWithRefreshToken, type CodexTokens } from "@/lib/ai/points/pkce-da-assinatura";
import type { createAdminClient } from "@/lib/supabase/admin";

type Admin = ReturnType<typeof createAdminClient>;


export const CODEX_LOGIN_LABEL = "ChatGPT subscription";


export const LOCK_WINDOW_MS = 30_000;


async function loginRow(admin: Admin, orgId: string): Promise<{ id: string } | null> {
  const { data } = await admin
    .from("ai_provider_credentials")
    .select("id")
    .eq("organization_id", orgId)
    .eq("provider", SUBSCRIPTION_PROVIDER)
    .eq("is_active", true)
    .maybeSingle();
  return (data as { id: string } | null) ?? null;
}

export type SaveLoginResult =
  | { ok: true; id: string }
  /** `modulo_desligado` = o interruptor da instalação está fora. */
  | { ok: false; motivo: "cifragem" | "label_em_uso" | "banco" | "modulo_desligado" };


export async function saveCodexLogin(p: {
  admin: Admin;
  orgId: string;
  userId: string;
  tokens: CodexTokens;
  requestId?: string;
}): Promise<SaveLoginResult> {
  if (!(await isModuleEnabled(p.admin, "login_codex"))) {
    return { ok: false, motivo: "modulo_desligado" };
  }
  const secret = JSON.stringify(p.tokens);


  const common = {
    admin: p.admin,
    orgId: p.orgId,
    userId: p.userId,
    label: CODEX_LOGIN_LABEL,
    apiKey: secret,
    ...(p.requestId ? { requestId: p.requestId } : {}),
  };

  const existing = await loginRow(p.admin, p.orgId);
  const r = existing
    ? await rotateCredential({
        ...common,
        provider: SUBSCRIPTION_PROVIDER,
        credentialId: existing.id,
      })
    : await saveLoginCredential(common);

  if (r.ok) return { ok: true, id: r.id };
  if (r.motivo === "cifragem" || r.motivo === "label_em_uso") return { ok: false, motivo: r.motivo };
  return { ok: false, motivo: "banco" };
}


export async function readCodexLogin(p: {
  admin: Admin;
  orgId: string;
}): Promise<CodexTokens | null> {
  try {
    if (!(await isModuleEnabled(p.admin, "login_codex"))) return null;
    const { data } = await p.admin
      .from("ai_provider_credentials")
      .select("api_key_encrypted, api_key_iv, api_key_tag, validated_at, is_active")
      .eq("organization_id", p.orgId)
      .eq("provider", SUBSCRIPTION_PROVIDER)
      .eq("is_active", true)
      .maybeSingle();
    if (!data?.validated_at) return null;
    const raw = decryptKey({
      ciphertext: byteaToBuffer(data.api_key_encrypted),
      iv: byteaToBuffer(data.api_key_iv),
      tag: byteaToBuffer(data.api_key_tag),
    });
    const json = JSON.parse(raw) as Partial<CodexTokens>;
    if (
      typeof json.access_token !== "string" ||
      typeof json.refresh_token !== "string" ||
      typeof json.client_id !== "string" ||
      !Array.isArray(json.scopes) ||
      !json.scopes.includes("chatgpt.tokens.use.direct")
    ) return null;
    return {
      access_token: json.access_token,
      refresh_token: json.refresh_token,
      client_id: json.client_id,
      ...(typeof json.id_token === "string" ? { id_token: json.id_token } : {}),
      ...(typeof json.subject === "string" ? { subject: json.subject } : {}),
      ...(typeof json.email === "string" ? { email: json.email } : {}),
      scopes: json.scopes,
      ...(typeof json.ext_agent_host_id === "string" ? { ext_agent_host_id: json.ext_agent_host_id } : {}),
      ...(typeof json.token_type === "string" ? { token_type: json.token_type } : {}),
      expires_at: typeof json.expires_at === "number" ? json.expires_at : null,


      ...(typeof json.proxima_renovacao_em === "number"
        ? { proxima_renovacao_em: json.proxima_renovacao_em }
        : {}),
    };
  } catch {
    return null;
  }
}


export async function disconnectCodexLogin(p: {
  admin: Admin;
  orgId: string;
}): Promise<boolean> {
  const { error } = await p.admin
    .from("ai_provider_credentials")
    .delete()
    .eq("organization_id", p.orgId)
    .eq("provider", SUBSCRIPTION_PROVIDER);
  return !error;
}

export type RenewalResult =
  | { ok: true; tokens: CodexTokens }
  /**
   * `em_curso` = OUTRO processo está renovando agora; `nao_encontrada`, a linha sumiu.
   *
   * `motivoDetalhe` (#3371, fatia 3) é o PORQUÊ da recusa — `refresh_token_revoked`,
   * `invalid_grant`, `token_expired`, `fetch_failed`, `timeout`, `recusado` ou
   * `desconhecido`. Antes ele não existia e ~500 tentativas em 26 h produziram um
   * único `falha` sem explicação, na tela e no log.
   */
  | {
      ok: false;
      motivo: "em_curso" | "nao_encontrada" | "falha" | "modulo_desligado";
      motivoDetalhe?: string;
    };


export async function renewWithDatabaseLock(p: {
  admin: Admin;
  orgId: string;
  credentialId: string;

  userId: string | null;
  renovar: (currentTokens: CodexTokens) => Promise<CodexTokens>;
}): Promise<RenewalResult> {
  if (!(await isModuleEnabled(p.admin, "login_codex"))) return { ok: false, motivo: "modulo_desligado" };

  const { data: current } = await p.admin
    .from("ai_provider_credentials")
    .select("api_key_encrypted, api_key_iv, api_key_tag, validated_at, updated_at")
    .eq("id", p.credentialId)
    .eq("organization_id", p.orgId)
    .eq("provider", SUBSCRIPTION_PROVIDER)
    .maybeSingle();
  if (!current) return { ok: false, motivo: "nao_encontrada" };

  const updatedAt = typeof current.updated_at === "string" ? current.updated_at : null;
  const limit = new Date(Date.now() - LOCK_WINDOW_MS).toISOString();


  const { data: wins } = await p.admin
    .from("ai_provider_credentials")
    .update({ updated_at: new Date().toISOString() })
    .eq("id", p.credentialId)
    .eq("organization_id", p.orgId)
    .lt("updated_at", limit)
    .select("id")
    .maybeSingle();
  if (!wins) return { ok: false, motivo: "em_curso" };

  let refreshed: CodexTokens;
  try {
    const currentItems = decryptKey({
      ciphertext: byteaToBuffer(current.api_key_encrypted),
      iv: byteaToBuffer(current.api_key_iv),
      tag: byteaToBuffer(current.api_key_tag),
    });
    const json = JSON.parse(currentItems) as Partial<CodexTokens>;
    if (typeof json.refresh_token !== "string" || typeof json.client_id !== "string") {
      return { ok: false, motivo: "falha" };
    }
    refreshed = await p.renovar({
      access_token: json.access_token ?? "",
      refresh_token: json.refresh_token,
      client_id: json.client_id,
      ...(typeof json.id_token === "string" ? { id_token: json.id_token } : {}),
      ...(typeof json.subject === "string" ? { subject: json.subject } : {}),
      ...(typeof json.email === "string" ? { email: json.email } : {}),
      ...(Array.isArray(json.scopes) ? { scopes: json.scopes } : {}),
      ...(typeof json.ext_agent_host_id === "string" ? { ext_agent_host_id: json.ext_agent_host_id } : {}),
      ...(typeof json.token_type === "string" ? { token_type: json.token_type } : {}),
      expires_at: typeof json.expires_at === "number" ? json.expires_at : null,
    });
    refreshed = {
      ...refreshed,
      client_id: refreshed.client_id ?? json.client_id,
      ...(refreshed.id_token ? {} : typeof json.id_token === "string" ? { id_token: json.id_token } : {}),
      ...(refreshed.subject ? {} : typeof json.subject === "string" ? { subject: json.subject } : {}),
      ...(refreshed.email ? {} : typeof json.email === "string" ? { email: json.email } : {}),
      scopes: refreshed.scopes ?? (Array.isArray(json.scopes) ? json.scopes : []),
      ...(refreshed.ext_agent_host_id
        ? {}
        : typeof json.ext_agent_host_id === "string"
          ? { ext_agent_host_id: json.ext_agent_host_id }
          : {}),
      token_type: refreshed.token_type ?? (typeof json.token_type === "string" ? json.token_type : "Bearer"),
    };


    refreshed = {
      ...refreshed,
      proxima_renovacao_em: nextRenewalAt(refreshed.expires_at),
    };
  } catch (error) {

    const reasonDetail = renewalRejectionDetail(error);


    await p.admin
      .from("ai_provider_credentials")
      .update({
        ...(updatedAt ? { updated_at: updatedAt } : {}),
        validation_error: `renovacao_recusada:${reasonDetail}`,
      })
      .eq("id", p.credentialId)
      .eq("organization_id", p.orgId);
    // Só o rótulo: a mensagem do provedor pode carregar o refresh_token
    // recusado, e log não é lugar de segredo.
    logger.warn("[assinatura] renovação recusada — o motivo fica registrado", {
      organization_id: p.orgId,
      credential_id: p.credentialId,
      motivo: reasonDetail,
    });
    return { ok: false, motivo: "falha", motivoDetalhe: reasonDetail };
  }

  const recorded = await rotateCredential({
    admin: p.admin,
    orgId: p.orgId,
    userId: p.userId,
    credentialId: p.credentialId,
    provider: SUBSCRIPTION_PROVIDER,
    apiKey: JSON.stringify(refreshed),
    label: CODEX_LOGIN_LABEL,
    manterModelos: true,
  });
  if (!recorded.ok) {


    return { ok: false, motivo: "falha", motivoDetalhe: "credential_nao_gravada" };
  }


  await closeSubscriptionNotice(p.admin, p.orgId).catch(() => "falhou");

  return { ok: true, tokens: refreshed };
}


export async function renewSubscriptionOnTurn(p: {
  admin: Admin;
  orgId: string;
}): Promise<RenewalResult> {
  const row = await loginRow(p.admin, p.orgId);
  if (row === null) return { ok: false, motivo: "nao_encontrada" };
  return renewWithDatabaseLock({
    admin: p.admin,
    orgId: p.orgId,
    credentialId: row.id,
    userId: null,
    renovar: (currentItems) => {
      if (!currentItems.client_id) throw new Error("credencial_siwc_sem_client_id");
      return renewWithRefreshToken({
        refreshToken: currentItems.refresh_token,
        clientId: currentItems.client_id,
      });
    },
  });
}


export async function readCodexLoginRenewingIfDue(p: {
  admin: Admin;
  orgId: string;

  agora?: number;
}): Promise<CodexTokens | null> {
  const tokens = await readCodexLogin(p);
  if (tokens === null) return null;


  if (!needsRefresh(tokens, p.agora)) return tokens;

  const row = await loginRow(p.admin, p.orgId);
  if (row === null) return tokens;

  let refreshed: CodexTokens | null = null;

  let refusalReason: string | null = null;
  try {
    await renewIfDue({
      expiraEm: tokens.expires_at,
      ...(p.agora === undefined ? {} : { agora: p.agora }),
      renovar: async () => {
        const r = await renewWithDatabaseLock({
          admin: p.admin,
          orgId: p.orgId,
          credentialId: row.id,
          userId: null,
          renovar: (currentItems) => {
            if (!currentItems.client_id) throw new Error("credencial_siwc_sem_client_id");
            return renewWithRefreshToken({ refreshToken: currentItems.refresh_token, clientId: currentItems.client_id });
          },
        });
        if (!r.ok) {
          refusalReason = r.motivoDetalhe ? `${r.motivo}:${r.motivoDetalhe}` : r.motivo;
          throw new Error(`renovacao_automática_recusada: ${refusalReason}`);
        }
        refreshed = r.tokens;
        return r.tokens;
      },
    });
  } catch (error) {


    logger.warn("[assinatura] a renovação automática não renovou — o token atual segue em uso", {
      organization_id: p.orgId,
      motivo: refusalReason ?? renewalRejectionDetail(error),
    });
  }
  return refreshed ?? tokens;
}
