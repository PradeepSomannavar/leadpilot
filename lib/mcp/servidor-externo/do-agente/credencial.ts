/**
 * Pedidos de autorização e credenciais OAuth POR CONTATO — o armazenamento
 * (`mcp_oauth_pedidos`, `contato_mcp_credenciais`, migration 9095).
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { logger } from "@/lib/logger";

import { abrir, apagado, cifrar } from "../cifra";
import {
  ErroDeOauth,
  type ClienteOauth,
  type OpcoesDeRede,
  type TokensDoContato,
  generateCodeVerifier,
  montarUrlDeAutorizacao,
  novoState,
  renovar,
  revogar,
} from "./oauth";
import { urlDeInicioMcp, urlDoCallbackMcp } from "./enderecos";
import type { ServidorDoAgenteComSegredo } from "./registro";


export const VALIDADE_DO_PEDIDO_MS = 10 * 60 * 1000;

export const MARGEM_DE_RENOVACAO_MS = 60 * 1000;



/**
 * Os escopos de um pedido: os do cadastro, ou o step-up pedido pelo servidor —
 * sempre LIMITADOS aos `escopos_pedidos` (o terceiro não amplia o que o admin …
 */
export function escoposDoPedido(registration: readonly string[], requests?: readonly string[]): string[] {
  if (!requests || requests.length === 0) return [...registration];
  if (registration.length === 0) return [];
  const allowed = new Set(registration);
  const inside = requests.filter((e) => allowed.has(e));
  return inside.length > 0 ? [...new Set(inside)] : [...registration];
}

/**
 * Cria o pedido de uso único e devolve o LINK CURTO. O contato e a conversa
 * vêm do turno (quem chama é o runtime, nunca o modelo).
 */
export async function criarPedidoDeAutorizacao(
  supabase: SupabaseClient,
  entry: {
    servidor: ServidorDoAgenteComSegredo;
    contactId: string;
    conversationId?: string;
    escopos?: readonly string[];
  },
): Promise<{ link: string; expiraEm: Date } | null> {
  const state = novoState();
  const expiresAt = new Date(Date.now() + VALIDADE_DO_PEDIDO_MS);
  const { error } = await supabase.from("mcp_oauth_pedidos").insert({
    id: state,
    organization_id: entry.servidor.organizationId,
    servidor_id: entry.servidor.id,
    contact_id: entry.contactId,
    conversation_id: entry.conversationId ?? null,
    ...cifrar("code_verifier", generateCodeVerifier()),
    escopos: escoposDoPedido(entry.servidor.escoposPedidos, entry.escopos),
    expira_em: expiresAt.toISOString(),
  });
  if (error) {
    logger.warn("nao foi possivel criar o pedido de autorizacao MCP", {
      organization_id: entry.servidor.organizationId,
      servidor_id: entry.servidor.id,
      error: error.message,
    });
    return null;
  }
  return { link: urlDeInicioMcp(state), expiraEm: expiresAt };
}

export interface PedidoLido {
  id: string;
  organizationId: string;
  servidorId: string;
  contactId: string;
  conversationId: string | null;
  codeVerifier: string;
  escopos: string[];
}

function readRequest(row: Record<string, unknown>): PedidoLido | null {
  const codeVerifier = abrir("code_verifier", row);
  if (!codeVerifier || typeof row.id !== "string") return null;
  return {
    id: row.id,
    organizationId: String(row.organization_id),
    servidorId: String(row.servidor_id),
    contactId: String(row.contact_id),
    conversationId: typeof row.conversation_id === "string" ? row.conversation_id : null,
    codeVerifier,
    escopos: Array.isArray(row.escopos) ? (row.escopos as string[]) : [],
  };
}

const COLUMNS_OF_REQUEST =
  "id, organization_id, servidor_id, contact_id, conversation_id, code_verifier_encrypted, code_verifier_iv, code_verifier_tag, escopos";

const STATE_VALID = /^[A-Za-z0-9_-]{43}$/;


export async function pedidoValido(supabase: SupabaseClient, state: string): Promise<PedidoLido | null> {
  if (!STATE_VALID.test(state)) return null;
  const { data, error } = await supabase
    .from("mcp_oauth_pedidos")
    .select(COLUMNS_OF_REQUEST)
    .eq("id", state)
    .is("usado_em", null)
    .gt("expira_em", new Date().toISOString())
    .maybeSingle();
  if (error || !data) return null;
  return readRequest(data as Record<string, unknown>);
}


export async function consumirPedido(supabase: SupabaseClient, state: string): Promise<PedidoLido | null> {
  if (!STATE_VALID.test(state)) return null;
  const now = new Date().toISOString();
  const { data, error } = await supabase
    .from("mcp_oauth_pedidos")
    .update({ usado_em: now })
    .eq("id", state)
    .is("usado_em", null)
    .gt("expira_em", now)
    .select(COLUMNS_OF_REQUEST)
    .maybeSingle();
  if (error || !data) return null;
  return readRequest(data as Record<string, unknown>);
}

/** URL do authorization server para o pedido — o destino do 302 do link curto. */
export function urlDeAutorizacaoDoPedido(server: ServidorDoAgenteComSegredo, request: PedidoLido): string | null {
  if (!server.oauth || !server.oauthClientId) return null;
  return montarUrlDeAutorizacao({
    authorizationEndpoint: server.oauth.authorization_endpoint,
    clientId: server.oauthClientId,
    redirectUri: urlDoCallbackMcp(server.id),
    state: request.id,
    codeVerifier: request.codeVerifier,
    escopos: request.escopos,
    recurso: server.oauth.recurso,
  });
}

/** O cliente OAuth do servidor, para troca, renovação e revogação. */
export function clienteDoServidor(server: ServidorDoAgenteComSegredo): ClienteOauth | null {
  if (!server.oauth || !server.oauthClientId) return null;
  return {
    tokenEndpoint: server.oauth.token_endpoint,
    clientId: server.oauthClientId,
    // Cliente do registro dinâmico é PÚBLICO (`token_endpoint_auth_method: none`):
    clientSecret: server.oauth.cliente_dinamico ? null : server.oauthClientSecret,
    ...(server.oauth.metodos_no_token ? { metodos: server.oauth.metodos_no_token } : {}),
    recurso: server.oauth.recurso,
  };
}

// ─── Credencial ──────────────────────────────────────────────────────────────

export interface CredencialDoContato {
  id: string;
  versao: number;
  accessToken: string;
  refreshToken: string | null;
  expiraEm: Date | null;
  escopos: string[];
}

const COLUMNS_OF_CREDENTIAL =
  "id, versao, access_token_encrypted, access_token_iv, access_token_tag, refresh_token_encrypted, refresh_token_iv, refresh_token_tag, expira_em, escopos, revogado_em, revogar_apos";

function columnsOfTokens(tokens: TokensDoContato) {
  return {
    ...cifrar("access_token", tokens.accessToken),
    ...(tokens.refreshToken ? cifrar("refresh_token", tokens.refreshToken) : apagado("refresh_token")),
    expira_em: tokens.expiraEm ? tokens.expiraEm.toISOString() : null,
    escopos: tokens.escopos,
  };
}

/**
 * A credencial VIVA do contato para o servidor, ou `null`. Revogada, com
 * revogação vencida ou com cifra que não abre = sem credencial.
 */
export async function credencialDoContato(
  supabase: SupabaseClient,
  organizationId: string,
  serverId: string,
  contactId: string,
): Promise<CredencialDoContato | null> {
  const { data, error } = await supabase
    .from("contato_mcp_credenciais")
    .select(COLUMNS_OF_CREDENTIAL)
    .eq("organization_id", organizationId)
    .eq("servidor_id", serverId)
    .eq("contact_id", contactId)
    .is("revogado_em", null)
    .maybeSingle();
  if (error || !data) return null;
  const row = data as Record<string, unknown>;
  if (typeof row.revogar_apos === "string" && new Date(row.revogar_apos).getTime() <= Date.now()) {
    return null;
  }
  const accessToken = abrir("access_token", row);
  if (!accessToken) return null;
  return {
    id: String(row.id),
    versao: Number(row.versao),
    accessToken,
    refreshToken: abrir("refresh_token", row),
    expiraEm: typeof row.expira_em === "string" ? new Date(row.expira_em) : null,
    escopos: Array.isArray(row.escopos) ? (row.escopos as string[]) : [],
  };
}

/**
 * Grava a credencial nova do (servidor, contato). Se havia uma viva, ela é
 * REVOGADA no terceiro antes (uma autorização nova substitui a anterior). …
 */
export async function gravarCredencial(
  supabase: SupabaseClient,
  server: ServidorDoAgenteComSegredo,
  contactId: string,
  tokens: TokensDoContato,
  options?: OpcoesDeRede & { revogarApos?: Date | null },
): Promise<boolean> {
  const previous = await credencialDoContato(supabase, server.organizationId, server.id, contactId);
  if (previous) await revogarNoTerceiro(server, previous, options);
  const { error } = await supabase.from("contato_mcp_credenciais").upsert(
    {
      organization_id: server.organizationId,
      servidor_id: server.id,
      contact_id: contactId,
      ...columnsOfTokens(tokens),
      // Versão NOVA, nunca `1`: uma renovação que leu a credencial ANTERIOR

      versao: Math.floor(Date.now() / 1000),
      revogado_em: null,
      revogar_apos: options?.revogarApos ? options.revogarApos.toISOString() : null,
      criado_em: new Date().toISOString(),
      atualizado_em: new Date().toISOString(),
    },
    { onConflict: "servidor_id,contact_id" },
  );
  if (error) {
    logger.warn("nao foi possivel gravar a credencial MCP do contato", {
      organization_id: server.organizationId,
      servidor_id: server.id,
      error: error.message,
    });
    return false;
  }
  return true;
}

/** Apaga a credencial (sem revogar no terceiro) — `invalid_grant`, LGPD. */
export async function apagarCredencial(
  supabase: SupabaseClient,
  organizationId: string,
  credentialId: string,
): Promise<void> {
  await supabase.from("contato_mcp_credenciais").delete().eq("organization_id", organizationId).eq("id", credentialId);
}

/** Espera antes de reler quando outro turno está renovando a mesma credencial. */
const WAIT_OF_RENEWAL_OTHER_MS = 400;


export async function renovarCredencial(
  supabase: SupabaseClient,
  server: ServidorDoAgenteComSegredo,
  contactId: string,
  credential: CredencialDoContato,
  options?: OpcoesDeRede,
): Promise<CredencialDoContato | null> {
  const customer = clienteDoServidor(server);
  if (!customer || !credential.refreshToken) return null;

  const claimed = credential.versao + 1;
  const { data: claim, error: errorOfClaim } = await supabase
    .from("contato_mcp_credenciais")
    .update({ versao: claimed, atualizado_em: new Date().toISOString() })
    .eq("organization_id", server.organizationId)
    .eq("id", credential.id)
    .eq("versao", credential.versao)
    .select("id")
    .maybeSingle();
  if (errorOfClaim) return null;
  if (!claim) {
    await new Promise((ok) => setTimeout(ok, WAIT_OF_RENEWAL_OTHER_MS));
    const reread = await credencialDoContato(supabase, server.organizationId, server.id, contactId);
    return reread && reread.accessToken !== credential.accessToken ? reread : null;
  }

  let newValues: TokensDoContato;
  try {
    newValues = await renovar(customer, credential.refreshToken, credential.escopos, options);
  } catch (err) {
    if (err instanceof ErroDeOauth && err.codigo === "invalid_grant") {
      await supabase
        .from("contato_mcp_credenciais")
        .delete()
        .eq("organization_id", server.organizationId)
        .eq("id", credential.id)
        .eq("versao", claimed);
      logger.info("refresh recusado com invalid_grant — credencial MCP do contato apagada", {
        organization_id: server.organizationId,
        servidor_id: server.id,
      });
    }
    return null;
  }
  const versionNew = claimed + 1;
  const { data, error } = await supabase
    .from("contato_mcp_credenciais")
    .update({ ...columnsOfTokens(newValues), versao: versionNew, atualizado_em: new Date().toISOString() })
    .eq("organization_id", server.organizationId)
    .eq("id", credential.id)
    .eq("versao", claimed)
    .select("id")
    .maybeSingle();
  if (error || !data) {

    return credencialDoContato(supabase, server.organizationId, server.id, contactId);
  }
  return {
    id: credential.id,
    versao: versionNew,
    accessToken: newValues.accessToken,
    refreshToken: newValues.refreshToken,
    expiraEm: newValues.expiraEm,
    escopos: newValues.escopos,
  };
}


export function expiraLogo(c: CredencialDoContato, now: number = Date.now()): boolean {
  return c.expiraEm !== null && c.expiraEm.getTime() - now < MARGEM_DE_RENOVACAO_MS;
}

/**
 * O token pronto para o turno: lido do banco PELO CONTATO DO TURNO e renovado
 * se está para expirar. `null` = sem acesso (monta `solicitar_acesso_*`).
 */
export async function credencialProntaParaOTurno(
  supabase: SupabaseClient,
  server: ServidorDoAgenteComSegredo,
  contactId: string,
  options?: OpcoesDeRede,
): Promise<CredencialDoContato | null> {
  const read = await credencialDoContato(supabase, server.organizationId, server.id, contactId);
  if (!read) return null;
  if (!expiraLogo(read)) return read;
  return renovarCredencial(supabase, server, contactId, read, options);
}

export async function marcarUso(supabase: SupabaseClient, organizationId: string, credentialId: string): Promise<void> {
  await supabase
    .from("contato_mcp_credenciais")
    .update({ ultimo_uso_em: new Date().toISOString() })
    .eq("organization_id", organizationId)
    .eq("id", credentialId);
}




export async function revogarNoTerceiro(
  server: ServidorDoAgenteComSegredo,
  credential: Pick<CredencialDoContato, "accessToken" | "refreshToken">,
  options?: OpcoesDeRede,
): Promise<boolean> {
  const revocationEndpoint = server.oauth?.revocation_endpoint;
  const customer = clienteDoServidor(server);
  if (!revocationEndpoint || !customer) return false;
  const target = { clientId: customer.clientId, clientSecret: customer.clientSecret ?? null, recurso: customer.recurso, revocationEndpoint };
  let ok = true;
  if (credential.refreshToken) ok = (await revogar(target, credential.refreshToken, "refresh_token", options)) && ok;
  ok = (await revogar(target, credential.accessToken, "access_token", options)) && ok;
  return ok;
}

/**
 * Revoga (terceiro + banco) uma credencial VIVA lida pelo id, dentro da
 * organização. `apagar` remove a linha inteira (LGPD, servidor
 */
export async function revogarCredencialPorId(
  supabase: SupabaseClient,
  server: ServidorDoAgenteComSegredo,
  credentialId: string,
  options?: OpcoesDeRede & { apagar?: boolean },
): Promise<{ revogadaNoTerceiro: boolean } | null> {
  const { data, error } = await supabase
    .from("contato_mcp_credenciais")
    .select(COLUMNS_OF_CREDENTIAL)
    .eq("organization_id", server.organizationId)
    .eq("servidor_id", server.id)
    .eq("id", credentialId)
    .is("revogado_em", null)
    .maybeSingle();
  if (error || !data) return null;
  const row = data as Record<string, unknown>;
  const version = Number(row.versao);
  const now = new Date().toISOString();
  const { data: won, error: errorOfClaim } = await supabase
    .from("contato_mcp_credenciais")
    .update({
      ...apagado("access_token"),
      ...apagado("refresh_token"),
      versao: version + 1,
      revogado_em: now,
      atualizado_em: now,
    })
    .eq("organization_id", server.organizationId)
    .eq("id", credentialId)
    .is("revogado_em", null)
    .eq("versao", version)
    .select("id")
    .maybeSingle();
  if (errorOfClaim || !won) return null;

  const accessToken = abrir("access_token", row);
  const revokedInThirdParty = accessToken
    ? await revogarNoTerceiro(server, { accessToken, refreshToken: abrir("refresh_token", row) }, options)
    : false;
  if (options?.apagar) await apagarCredencial(supabase, server.organizationId, credentialId);
  return { revogadaNoTerceiro: revokedInThirdParty };
}

/** O que a ficha do contato mostra: nunca o token. */
export interface AcessoDoContato {
  id: string;
  servidorId: string;
  servidorNome: string;
  agenteId: string;
  escopos: string[];
  desde: string;
  ultimoUso: string | null;
  revogarApos: string | null;
}

export async function listarAcessosDoContato(
  supabase: SupabaseClient,
  organizationId: string,
  contactId: string,
): Promise<AcessoDoContato[]> {
  const { data, error } = await supabase
    .from("contato_mcp_credenciais")
    .select("id, servidor_id, escopos, criado_em, ultimo_uso_em, revogar_apos, ai_agent_mcp_servers(nome, agent_id)")
    .eq("organization_id", organizationId)
    .eq("contact_id", contactId)
    .is("revogado_em", null)
    .order("criado_em", { ascending: false });
  if (error) return [];
  return ((data ?? []) as Record<string, unknown>[]).map((l) => {
    const s = (l.ai_agent_mcp_servers ?? {}) as { nome?: string; agent_id?: string };
    return {
      id: String(l.id),
      servidorId: String(l.servidor_id),
      servidorNome: s.nome ?? "",
      agenteId: s.agent_id ?? "",
      escopos: Array.isArray(l.escopos) ? (l.escopos as string[]) : [],
      desde: String(l.criado_em),
      ultimoUso: typeof l.ultimo_uso_em === "string" ? l.ultimo_uso_em : null,
      revogarApos: typeof l.revogar_apos === "string" ? l.revogar_apos : null,
    };
  });
}
