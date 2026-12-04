
import { byteaToBuffer, decryptKey } from "@/lib/crypto/aes_gcm";
import { guardarCredencialDoLogin, rotacionarCredencial } from "@/lib/ai/credenciais/guardar";
import { moduloLigado } from "@/lib/instalacao/modulos";
import { PROVEDOR_POR_ASSINATURA } from "@/lib/ai/pontos/provedores";
import {
  detalheDaRecusaDeRenovacao,
  precisaRenovar,
  proximaRenovacaoEm,
  renovarSeProxima,
} from "@/lib/ai/pontos/renovacao-da-assinatura";
import { logger } from "@/lib/logger";
import { fecharAvisoDaAssinatura } from "@/lib/ai/credenciais/aviso-da-assinatura";
import { renovarPorRefreshToken, type TokensDoCodex } from "@/lib/ai/pontos/pkce-da-assinatura";
import type { createAdminClient } from "@/lib/supabase/admin";

type Admin = ReturnType<typeof createAdminClient>;


export const ROTULO_DO_LOGIN_CODEX = "ChatGPT subscription";


export const JANELA_DA_TRAVA_MS = 30_000;


async function loginRow(admin: Admin, orgId: string): Promise<{ id: string } | null> {
  const { data } = await admin
    .from("ai_provider_credentials")
    .select("id")
    .eq("organization_id", orgId)
    .eq("provider", PROVEDOR_POR_ASSINATURA)
    .eq("is_active", true)
    .maybeSingle();
  return (data as { id: string } | null) ?? null;
}

export type ResultadoDeGuardarLogin =
  | { ok: true; id: string }
  /** `modulo_desligado` = o interruptor da instalação está fora. */
  | { ok: false; motivo: "cifragem" | "label_em_uso" | "banco" | "modulo_desligado" };


export async function guardarLoginCodex(p: {
  admin: Admin;
  orgId: string;
  userId: string;
  tokens: TokensDoCodex;
  requestId?: string;
}): Promise<ResultadoDeGuardarLogin> {
  if (!(await moduloLigado(p.admin, "login_codex"))) {
    return { ok: false, motivo: "modulo_desligado" };
  }
  const secret = JSON.stringify(p.tokens);


  const common = {
    admin: p.admin,
    orgId: p.orgId,
    userId: p.userId,
    label: ROTULO_DO_LOGIN_CODEX,
    apiKey: secret,
    ...(p.requestId ? { requestId: p.requestId } : {}),
  };

  const existing = await loginRow(p.admin, p.orgId);
  const r = existing
    ? await rotacionarCredencial({
        ...common,
        provider: PROVEDOR_POR_ASSINATURA,
        credentialId: existing.id,
      })
    : await guardarCredencialDoLogin(common);

  if (r.ok) return { ok: true, id: r.id };
  if (r.motivo === "cifragem" || r.motivo === "label_em_uso") return { ok: false, motivo: r.motivo };
  return { ok: false, motivo: "banco" };
}


export async function lerLoginCodex(p: {
  admin: Admin;
  orgId: string;
}): Promise<TokensDoCodex | null> {
  try {
    if (!(await moduloLigado(p.admin, "login_codex"))) return null;
    const { data } = await p.admin
      .from("ai_provider_credentials")
      .select("api_key_encrypted, api_key_iv, api_key_tag, validated_at, is_active")
      .eq("organization_id", p.orgId)
      .eq("provider", PROVEDOR_POR_ASSINATURA)
      .eq("is_active", true)
      .maybeSingle();
    if (!data?.validated_at) return null;
    const raw = decryptKey({
      ciphertext: byteaToBuffer(data.api_key_encrypted),
      iv: byteaToBuffer(data.api_key_iv),
      tag: byteaToBuffer(data.api_key_tag),
    });
    const json = JSON.parse(raw) as Partial<TokensDoCodex>;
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


export async function desconectarLoginCodex(p: {
  admin: Admin;
  orgId: string;
}): Promise<boolean> {
  const { error } = await p.admin
    .from("ai_provider_credentials")
    .delete()
    .eq("organization_id", p.orgId)
    .eq("provider", PROVEDOR_POR_ASSINATURA);
  return !error;
}

export type ResultadoDaRenovacao =
  | { ok: true; tokens: TokensDoCodex }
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


export async function renovarComTravaDeBanco(p: {
  admin: Admin;
  orgId: string;
  credentialId: string;

  userId: string | null;
  renovar: (currentTokens: TokensDoCodex) => Promise<TokensDoCodex>;
}): Promise<ResultadoDaRenovacao> {
  if (!(await moduloLigado(p.admin, "login_codex"))) return { ok: false, motivo: "modulo_desligado" };

  const { data: current } = await p.admin
    .from("ai_provider_credentials")
    .select("api_key_encrypted, api_key_iv, api_key_tag, validated_at, updated_at")
    .eq("id", p.credentialId)
    .eq("organization_id", p.orgId)
    .eq("provider", PROVEDOR_POR_ASSINATURA)
    .maybeSingle();
  if (!current) return { ok: false, motivo: "nao_encontrada" };

  const updatedAt = typeof current.updated_at === "string" ? current.updated_at : null;
  const limit = new Date(Date.now() - JANELA_DA_TRAVA_MS).toISOString();


  const { data: wins } = await p.admin
    .from("ai_provider_credentials")
    .update({ updated_at: new Date().toISOString() })
    .eq("id", p.credentialId)
    .eq("organization_id", p.orgId)
    .lt("updated_at", limit)
    .select("id")
    .maybeSingle();
  if (!wins) return { ok: false, motivo: "em_curso" };

  let refreshed: TokensDoCodex;
  try {
    const currentItems = decryptKey({
      ciphertext: byteaToBuffer(current.api_key_encrypted),
      iv: byteaToBuffer(current.api_key_iv),
      tag: byteaToBuffer(current.api_key_tag),
    });
    const json = JSON.parse(currentItems) as Partial<TokensDoCodex>;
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
      proxima_renovacao_em: proximaRenovacaoEm(refreshed.expires_at),
    };
  } catch (error) {

    const reasonDetail = detalheDaRecusaDeRenovacao(error);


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

  const recorded = await rotacionarCredencial({
    admin: p.admin,
    orgId: p.orgId,
    userId: p.userId,
    credentialId: p.credentialId,
    provider: PROVEDOR_POR_ASSINATURA,
    apiKey: JSON.stringify(refreshed),
    label: ROTULO_DO_LOGIN_CODEX,
    manterModelos: true,
  });
  if (!recorded.ok) {


    return { ok: false, motivo: "falha", motivoDetalhe: "credential_nao_gravada" };
  }


  await fecharAvisoDaAssinatura(p.admin, p.orgId).catch(() => "falhou");

  return { ok: true, tokens: refreshed };
}


export async function renovarAssinaturaNoTurno(p: {
  admin: Admin;
  orgId: string;
}): Promise<ResultadoDaRenovacao> {
  const row = await loginRow(p.admin, p.orgId);
  if (row === null) return { ok: false, motivo: "nao_encontrada" };
  return renovarComTravaDeBanco({
    admin: p.admin,
    orgId: p.orgId,
    credentialId: row.id,
    userId: null,
    renovar: (currentItems) => {
      if (!currentItems.client_id) throw new Error("credencial_siwc_sem_client_id");
      return renovarPorRefreshToken({
        refreshToken: currentItems.refresh_token,
        clientId: currentItems.client_id,
      });
    },
  });
}


export async function lerLoginCodexRenovandoSeProxima(p: {
  admin: Admin;
  orgId: string;

  agora?: number;
}): Promise<TokensDoCodex | null> {
  const tokens = await lerLoginCodex(p);
  if (tokens === null) return null;


  if (!precisaRenovar(tokens, p.agora)) return tokens;

  const row = await loginRow(p.admin, p.orgId);
  if (row === null) return tokens;

  let refreshed: TokensDoCodex | null = null;

  let refusalReason: string | null = null;
  try {
    await renovarSeProxima({
      expiraEm: tokens.expires_at,
      ...(p.agora === undefined ? {} : { agora: p.agora }),
      renovar: async () => {
        const r = await renovarComTravaDeBanco({
          admin: p.admin,
          orgId: p.orgId,
          credentialId: row.id,
          userId: null,
          renovar: (currentItems) => {
            if (!currentItems.client_id) throw new Error("credencial_siwc_sem_client_id");
            return renovarPorRefreshToken({ refreshToken: currentItems.refresh_token, clientId: currentItems.client_id });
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
      motivo: refusalReason ?? detalheDaRecusaDeRenovacao(error),
    });
  }
  return refreshed ?? tokens;
}
