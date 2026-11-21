/**
 * A CONTA DE UMA EMPRESA — onde o par de tokens do Codex mora, quem lê e quem
 * renova.
 */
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

/** O rótulo da linha — fixo, porque é uma por empresa. */
export const ROTULO_DO_LOGIN_CODEX = "ChatGPT subscription";

/**
 * A janela da trava de renovação no BANCO. Quem vence o `UPDATE` condicional
 * segura a renovação por este tempo;
 */
export const JANELA_DA_TRAVA_MS = 30_000;

/** Uma linha de login desta empresa, ou `null`. */
async function linhaDoLogin(admin: Admin, orgId: string): Promise<{ id: string } | null> {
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

/**
 * GRAVA o par de tokens da empresa — insert novo, ou a MESMA linha quando ela
 * já existe (conectar de novo não pode deixar uma segunda linha atrás).
 */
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
  const segredo = JSON.stringify(p.tokens);
  // O `provider` entra DENTRO do literal do argumento, e não numa variável
  // intermediária:
  const comum = {
    admin: p.admin,
    orgId: p.orgId,
    userId: p.userId,
    label: ROTULO_DO_LOGIN_CODEX,
    apiKey: segredo,
    ...(p.requestId ? { requestId: p.requestId } : {}),
  };

  const existente = await linhaDoLogin(p.admin, p.orgId);
  const r = existente
    ? await rotacionarCredencial({
        ...comum,
        provider: PROVEDOR_POR_ASSINATURA,
        credentialId: existente.id,
      })
    : await guardarCredencialDoLogin(comum);

  if (r.ok) return { ok: true, id: r.id };
  if (r.motivo === "cifragem" || r.motivo === "label_em_uso") return { ok: false, motivo: r.motivo };
  return { ok: false, motivo: "banco" };
}

/**
 * LÊ o par de tokens da empresa, decifrado. `null` quando o módulo está
 * desligado, quando não há linha, quando o envelope não abre ou quando o JSON …
 */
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
    const bruto = decryptKey({
      ciphertext: byteaToBuffer(data.api_key_encrypted),
      iv: byteaToBuffer(data.api_key_iv),
      tag: byteaToBuffer(data.api_key_tag),
    });
    const json = JSON.parse(bruto) as Partial<TokensDoCodex>;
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
      // O marco da última rotação (#3371, fatia 5). Vem do JSON gravado, e sem
      // ele a decisão de renovar volta à régua de 8 dias — uma vez só.
      ...(typeof json.proxima_renovacao_em === "number"
        ? { proxima_renovacao_em: json.proxima_renovacao_em }
        : {}),
    };
  } catch {
    return null;
  }
}

/**
 * DESCONECTA: apaga a linha da empresa. Com o módulo desligado também apaga —
 * desligar é a decisão de quem administra a instalação, e a conta continua …
 */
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

/** A TRAVA CONTRA RENOVAÇÃO SIMULTÂNEA — NO BANCO, não em memória. */
export async function renovarComTravaDeBanco(p: {
  admin: Admin;
  orgId: string;
  credentialId: string;
  /** Quem pediu (o botão de revalidar). `null` = renovação automática, sem usuário. */
  userId: string | null;
  renovar: (tokensAtuais: TokensDoCodex) => Promise<TokensDoCodex>;
}): Promise<ResultadoDaRenovacao> {
  if (!(await moduloLigado(p.admin, "login_codex"))) return { ok: false, motivo: "modulo_desligado" };

  const { data: atual } = await p.admin
    .from("ai_provider_credentials")
    .select("api_key_encrypted, api_key_iv, api_key_tag, validated_at, updated_at")
    .eq("id", p.credentialId)
    .eq("organization_id", p.orgId)
    .eq("provider", PROVEDOR_POR_ASSINATURA)
    .maybeSingle();
  if (!atual) return { ok: false, motivo: "nao_encontrada" };

  const atualizadoEm = typeof atual.updated_at === "string" ? atual.updated_at : null;
  const limite = new Date(Date.now() - JANELA_DA_TRAVA_MS).toISOString();

  // A APROPRIAÇÃO: só vence quem encontra a linha com `updated_at` antigo.
  const { data: ganha } = await p.admin
    .from("ai_provider_credentials")
    .update({ updated_at: new Date().toISOString() })
    .eq("id", p.credentialId)
    .eq("organization_id", p.orgId)
    .lt("updated_at", limite)
    .select("id")
    .maybeSingle();
  if (!ganha) return { ok: false, motivo: "em_curso" };

  let renovados: TokensDoCodex;
  try {
    const atuais = decryptKey({
      ciphertext: byteaToBuffer(atual.api_key_encrypted),
      iv: byteaToBuffer(atual.api_key_iv),
      tag: byteaToBuffer(atual.api_key_tag),
    });
    const json = JSON.parse(atuais) as Partial<TokensDoCodex>;
    if (typeof json.refresh_token !== "string" || typeof json.client_id !== "string") {
      return { ok: false, motivo: "falha" };
    }
    renovados = await p.renovar({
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
    renovados = {
      ...renovados,
      client_id: renovados.client_id ?? json.client_id,
      ...(renovados.id_token ? {} : typeof json.id_token === "string" ? { id_token: json.id_token } : {}),
      ...(renovados.subject ? {} : typeof json.subject === "string" ? { subject: json.subject } : {}),
      ...(renovados.email ? {} : typeof json.email === "string" ? { email: json.email } : {}),
      scopes: renovados.scopes ?? (Array.isArray(json.scopes) ? json.scopes : []),
      ...(renovados.ext_agent_host_id
        ? {}
        : typeof json.ext_agent_host_id === "string"
          ? { ext_agent_host_id: json.ext_agent_host_id }
          : {}),
      token_type: renovados.token_type ?? (typeof json.token_type === "string" ? json.token_type : "Bearer"),
    };
    // O `expires_at` do token NOVO e o marco que fecha a janela desta rotação
    // (#3371, fatia 5).
    renovados = {
      ...renovados,
      proxima_renovacao_em: proximaRenovacaoEm(renovados.expires_at),
    };
  } catch (erro) {
    // A renovação falhou — e o MOTIVO fica registrado (#3371, fatia 3).
    const motivoDetalhe = detalheDaRecusaDeRenovacao(erro);
    // Devolve o relógio de aprovação ao valor lido, para que a próxima
    // tentativa não espere 30 s por uma trava que ninguém segura — e grava o …
    await p.admin
      .from("ai_provider_credentials")
      .update({
        ...(atualizadoEm ? { updated_at: atualizadoEm } : {}),
        validation_error: `renovacao_recusada:${motivoDetalhe}`,
      })
      .eq("id", p.credentialId)
      .eq("organization_id", p.orgId);
    // Só o rótulo: a mensagem do provedor pode carregar o refresh_token
    // recusado, e log não é lugar de segredo.
    logger.warn("[assinatura] renovação recusada — o motivo fica registrado", {
      organization_id: p.orgId,
      credential_id: p.credentialId,
      motivo: motivoDetalhe,
    });
    return { ok: false, motivo: "falha", motivoDetalhe };
  }

  const gravado = await rotacionarCredencial({
    admin: p.admin,
    orgId: p.orgId,
    userId: p.userId,
    credentialId: p.credentialId,
    provider: PROVEDOR_POR_ASSINATURA,
    apiKey: JSON.stringify(renovados),
    label: ROTULO_DO_LOGIN_CODEX,
    manterModelos: true,
  });
  if (!gravado.ok) {
    // A troca com o provedor deu certo e a gravação não: o motivo tem nome
    // próprio, senão este caso (credencial que não aceita o par novo) ficaria …
    return { ok: false, motivo: "falha", motivoDetalhe: "credential_nao_gravada" };
  }

  // O login voltou: o aviso único da Central fecha aqui (#3371, fatia 2).
  await fecharAvisoDaAssinatura(p.admin, p.orgId).catch(() => "falhou");

  return { ok: true, tokens: renovados };
}

/** RENOVA AGORA, PORQUE O PROVEDOR ACABOU DE RECUSAR O TOKEN (#3371, fatia 4). */
export async function renovarAssinaturaNoTurno(p: {
  admin: Admin;
  orgId: string;
}): Promise<ResultadoDaRenovacao> {
  const linha = await linhaDoLogin(p.admin, p.orgId);
  if (linha === null) return { ok: false, motivo: "nao_encontrada" };
  return renovarComTravaDeBanco({
    admin: p.admin,
    orgId: p.orgId,
    credentialId: linha.id,
    userId: null,
    renovar: (atuais) => {
      if (!atuais.client_id) throw new Error("credencial_siwc_sem_client_id");
      return renovarPorRefreshToken({
        refreshToken: atuais.refresh_token,
        clientId: atuais.client_id,
      });
    },
  });
}

/**
 * LÊ o par da empresa e, quando a janela de renovação abriu, RENOVA antes de
 * devolver — é este que o caminho do agente chama (#1639, parte 2).
 */
export async function lerLoginCodexRenovandoSeProxima(p: {
  admin: Admin;
  orgId: string;
  /** Só para teste: o relógio da janela de renovação. */
  agora?: number;
}): Promise<TokensDoCodex | null> {
  const tokens = await lerLoginCodex(p);
  if (tokens === null) return null;
  // `precisaRenovar` e não `renovacaoProxima`: a janela de 8 dias é maior que a
  // vida do access_token, então a régua antiga respondia "renove" em TODO turno …
  if (!precisaRenovar(tokens, p.agora)) return tokens;

  const linha = await linhaDoLogin(p.admin, p.orgId);
  if (linha === null) return tokens;

  let renovados: TokensDoCodex | null = null;
  // O motivo da recusa atravessa o `throw` para chegar ao log deste nível:
  let motivoDaRecusa: string | null = null;
  try {
    await renovarSeProxima({
      expiraEm: tokens.expires_at,
      ...(p.agora === undefined ? {} : { agora: p.agora }),
      renovar: async () => {
        const r = await renovarComTravaDeBanco({
          admin: p.admin,
          orgId: p.orgId,
          credentialId: linha.id,
          userId: null,
          renovar: (atuais) => {
            if (!atuais.client_id) throw new Error("credencial_siwc_sem_client_id");
            return renovarPorRefreshToken({ refreshToken: atuais.refresh_token, clientId: atuais.client_id });
          },
        });
        if (!r.ok) {
          motivoDaRecusa = r.motivoDetalhe ? `${r.motivo}:${r.motivoDetalhe}` : r.motivo;
          throw new Error(`renovacao_automática_recusada: ${motivoDaRecusa}`);
        }
        renovados = r.tokens;
        return r.tokens;
      },
    });
  } catch (erro) {
    // Renovação recusada, em curso noutro processo ou módulo desligado no meio
    // do caminho. O token que já temos segue em uso;
    logger.warn("[assinatura] a renovação automática não renovou — o token atual segue em uso", {
      organization_id: p.orgId,
      motivo: motivoDaRecusa ?? detalheDaRecusaDeRenovacao(erro),
    });
  }
  return renovados ?? tokens;
}
