/**
 * Pedidos de autorização e credenciais OAuth POR CONTATO — o armazenamento
 * (`mcp_oauth_pedidos`, `contato_mcp_credenciais`, migration 9095).
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { logger } from "@/lib/logger";

import { decrypt, clearedSecretColumns, encrypt } from "../cipher";
import {
  OauthError,
  type OauthClient,
  type NetworkOptions,
  type ContactTokens,
  generateCodeVerifier,
  buildAuthorizationUrl,
  newState,
  refresh,
  revoke,
} from "./oauth";
import { mcpStartUrl, mcpCallbackUrl } from "./addresses";
import type { AgentServerWithSecret } from "./record";


export const REQUEST_TTL_MS = 10 * 60 * 1000;

export const REFRESH_MARGIN_MS = 60 * 1000;



/**
 * Os escopos de um pedido: os do cadastro, ou o step-up pedido pelo servidor —
 * sempre LIMITADOS aos `escopos_pedidos` (o terceiro não amplia o que o admin …
 */
export function requestScopes(registration: readonly string[], requests?: readonly string[]): string[] {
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
export async function createAuthorizationRequest(
  supabase: SupabaseClient,
  entry: {
    servidor: AgentServerWithSecret;
    contactId: string;
    conversationId?: string;
    escopos?: readonly string[];
  },
): Promise<{ link: string; expiraEm: Date } | null> {
  const state = newState();
  const expiresAt = new Date(Date.now() + REQUEST_TTL_MS);
  const { error } = await supabase.from("mcp_oauth_requests").insert({
    id: state,
    organization_id: entry.servidor.organizationId,
    server_id: entry.servidor.id,
    contact_id: entry.contactId,
    conversation_id: entry.conversationId ?? null,
    ...encrypt("code_verifier", generateCodeVerifier()),
    scopes: requestScopes(entry.servidor.escoposPedidos, entry.escopos),
    expires_at: expiresAt.toISOString(),
  });
  if (error) {
    logger.warn("nao foi possivel criar o pedido de autorizacao MCP", {
      organization_id: entry.servidor.organizationId,
      servidor_id: entry.servidor.id,
      error: error.message,
    });
    return null;
  }
  return { link: mcpStartUrl(state), expiraEm: expiresAt };
}

export interface ReadRequest {
  id: string;
  organizationId: string;
  servidorId: string;
  contactId: string;
  conversationId: string | null;
  codeVerifier: string;
  escopos: string[];
}

function readRequest(row: Record<string, unknown>): ReadRequest | null {
  const codeVerifier = decrypt("code_verifier", row);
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
  "id, organization_id, servidor_id:server_id, contact_id, conversation_id, code_verifier_encrypted, code_verifier_iv, code_verifier_tag, escopos:scopes";

const STATE_VALID = /^[A-Za-z0-9_-]{43}$/;


export async function validRequest(supabase: SupabaseClient, state: string): Promise<ReadRequest | null> {
  if (!STATE_VALID.test(state)) return null;
  const { data, error } = await supabase
    .from("mcp_oauth_requests")
    .select(COLUMNS_OF_REQUEST)
    .eq("id", state)
    .is("used_at", null)
    .gt("expires_at", new Date().toISOString())
    .maybeSingle();
  if (error || !data) return null;
  return readRequest(data as Record<string, unknown>);
}


export async function consumeRequest(supabase: SupabaseClient, state: string): Promise<ReadRequest | null> {
  if (!STATE_VALID.test(state)) return null;
  const now = new Date().toISOString();
  const { data, error } = await supabase
    .from("mcp_oauth_requests")
    .update({ used_at: now })
    .eq("id", state)
    .is("used_at", null)
    .gt("expires_at", now)
    .select(COLUMNS_OF_REQUEST)
    .maybeSingle();
  if (error || !data) return null;
  return readRequest(data as Record<string, unknown>);
}

/** URL do authorization server para o pedido — o destino do 302 do link curto. */
export function requestAuthorizationUrl(server: AgentServerWithSecret, request: ReadRequest): string | null {
  if (!server.oauth || !server.oauthClientId) return null;
  return buildAuthorizationUrl({
    authorizationEndpoint: server.oauth.authorization_endpoint,
    clientId: server.oauthClientId,
    redirectUri: mcpCallbackUrl(server.id),
    state: request.id,
    codeVerifier: request.codeVerifier,
    escopos: request.escopos,
    recurso: server.oauth.recurso,
  });
}

/** O cliente OAuth do servidor, para troca, renovação e revogação. */
export function serverClient(server: AgentServerWithSecret): OauthClient | null {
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

export interface ContactCredential {
  id: string;
  versao: number;
  accessToken: string;
  refreshToken: string | null;
  expiraEm: Date | null;
  escopos: string[];
}

const COLUMNS_OF_CREDENTIAL =
  "id, versao:version, access_token_encrypted, access_token_iv, access_token_tag, refresh_token_encrypted, refresh_token_iv, refresh_token_tag, expira_em:expires_at, escopos:scopes, revogado_em:revoked_at, revogar_apos:revoke_after";

function columnsOfTokens(tokens: ContactTokens) {
  return {
    ...encrypt("access_token", tokens.accessToken),
    ...(tokens.refreshToken ? encrypt("refresh_token", tokens.refreshToken) : clearedSecretColumns("refresh_token")),
    expires_at: tokens.expiraEm ? tokens.expiraEm.toISOString() : null,
    scopes: tokens.escopos,
  };
}

/**
 * A credencial VIVA do contato para o servidor, ou `null`. Revogada, com
 * revogação vencida ou com cifra que não abre = sem credencial.
 */
export async function contactCredential(
  supabase: SupabaseClient,
  organizationId: string,
  serverId: string,
  contactId: string,
): Promise<ContactCredential | null> {
  const { data, error } = await supabase
    .from("contact_mcp_credentials")
    .select(COLUMNS_OF_CREDENTIAL)
    .eq("organization_id", organizationId)
    .eq("server_id", serverId)
    .eq("contact_id", contactId)
    .is("revoked_at", null)
    .maybeSingle();
  if (error || !data) return null;
  const row = data as Record<string, unknown>;
  if (typeof row.revogar_apos === "string" && new Date(row.revogar_apos).getTime() <= Date.now()) {
    return null;
  }
  const accessToken = decrypt("access_token", row);
  if (!accessToken) return null;
  return {
    id: String(row.id),
    versao: Number(row.versao),
    accessToken,
    refreshToken: decrypt("refresh_token", row),
    expiraEm: typeof row.expira_em === "string" ? new Date(row.expira_em) : null,
    escopos: Array.isArray(row.escopos) ? (row.escopos as string[]) : [],
  };
}

/**
 * Grava a credencial nova do (servidor, contato). Se havia uma viva, ela é
 * REVOGADA no terceiro antes (uma autorização nova substitui a anterior). …
 */
export async function saveCredential(
  supabase: SupabaseClient,
  server: AgentServerWithSecret,
  contactId: string,
  tokens: ContactTokens,
  options?: NetworkOptions & { revogarApos?: Date | null },
): Promise<boolean> {
  const previous = await contactCredential(supabase, server.organizationId, server.id, contactId);
  if (previous) await revokeAtProvider(server, previous, options);
  const { error } = await supabase.from("contact_mcp_credentials").upsert(
    {
      organization_id: server.organizationId,
      server_id: server.id,
      contact_id: contactId,
      ...columnsOfTokens(tokens),
      version: Math.floor(Date.now() / 1000),
      revoked_at: null,
      revoke_after: options?.revogarApos ? options.revogarApos.toISOString() : null,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    },
    { onConflict: "server_id,contact_id" },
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
export async function deleteCredential(
  supabase: SupabaseClient,
  organizationId: string,
  credentialId: string,
): Promise<void> {
  await supabase.from("contact_mcp_credentials").delete().eq("organization_id", organizationId).eq("id", credentialId);
}

/** Espera antes de reler quando outro turno está renovando a mesma credencial. */
const WAIT_OF_RENEWAL_OTHER_MS = 400;


export async function refreshCredential(
  supabase: SupabaseClient,
  server: AgentServerWithSecret,
  contactId: string,
  credential: ContactCredential,
  options?: NetworkOptions,
): Promise<ContactCredential | null> {
  const customer = serverClient(server);
  if (!customer || !credential.refreshToken) return null;

  const claimed = credential.versao + 1;
  const { data: claim, error: errorOfClaim } = await supabase
    .from("contact_mcp_credentials")
    .update({ version: claimed, updated_at: new Date().toISOString() })
    .eq("organization_id", server.organizationId)
    .eq("id", credential.id)
    .eq("version", credential.versao)
    .select("id")
    .maybeSingle();
  if (errorOfClaim) return null;
  if (!claim) {
    await new Promise((ok) => setTimeout(ok, WAIT_OF_RENEWAL_OTHER_MS));
    const reread = await contactCredential(supabase, server.organizationId, server.id, contactId);
    return reread && reread.accessToken !== credential.accessToken ? reread : null;
  }

  let newValues: ContactTokens;
  try {
    newValues = await refresh(customer, credential.refreshToken, credential.escopos, options);
  } catch (err) {
    if (err instanceof OauthError && err.codigo === "invalid_grant") {
      await supabase
        .from("contact_mcp_credentials")
        .delete()
        .eq("organization_id", server.organizationId)
        .eq("id", credential.id)
        .eq("version", claimed);
      logger.info("refresh recusado com invalid_grant — credencial MCP do contato apagada", {
        organization_id: server.organizationId,
        servidor_id: server.id,
      });
    }
    return null;
  }
  const versionNew = claimed + 1;
  const { data, error } = await supabase
    .from("contact_mcp_credentials")
    .update({ ...columnsOfTokens(newValues), version: versionNew, updated_at: new Date().toISOString() })
    .eq("organization_id", server.organizationId)
    .eq("id", credential.id)
    .eq("version", claimed)
    .select("id")
    .maybeSingle();
  if (error || !data) {

    return contactCredential(supabase, server.organizationId, server.id, contactId);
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


export function expiresSoon(c: ContactCredential, now: number = Date.now()): boolean {
  return c.expiraEm !== null && c.expiraEm.getTime() - now < REFRESH_MARGIN_MS;
}

/**
 * O token pronto para o turno: lido do banco PELO CONTATO DO TURNO e renovado
 * se está para expirar. `null` = sem acesso (monta `solicitar_acesso_*`).
 */
export async function turnReadyCredential(
  supabase: SupabaseClient,
  server: AgentServerWithSecret,
  contactId: string,
  options?: NetworkOptions,
): Promise<ContactCredential | null> {
  const read = await contactCredential(supabase, server.organizationId, server.id, contactId);
  if (!read) return null;
  if (!expiresSoon(read)) return read;
  return refreshCredential(supabase, server, contactId, read, options);
}

export async function markUsed(supabase: SupabaseClient, organizationId: string, credentialId: string): Promise<void> {
  await supabase
    .from("contact_mcp_credentials")
    .update({ last_used_at: new Date().toISOString() })
    .eq("organization_id", organizationId)
    .eq("id", credentialId);
}




export async function revokeAtProvider(
  server: AgentServerWithSecret,
  credential: Pick<ContactCredential, "accessToken" | "refreshToken">,
  options?: NetworkOptions,
): Promise<boolean> {
  const revocationEndpoint = server.oauth?.revocation_endpoint;
  const customer = serverClient(server);
  if (!revocationEndpoint || !customer) return false;
  const target = { clientId: customer.clientId, clientSecret: customer.clientSecret ?? null, recurso: customer.recurso, revocationEndpoint };
  let ok = true;
  if (credential.refreshToken) ok = (await revoke(target, credential.refreshToken, "refresh_token", options)) && ok;
  ok = (await revoke(target, credential.accessToken, "access_token", options)) && ok;
  return ok;
}

/**
 * Revoga (terceiro + banco) uma credencial VIVA lida pelo id, dentro da
 * organização. `apagar` remove a linha inteira (LGPD, servidor
 */
export async function revokeCredentialById(
  supabase: SupabaseClient,
  server: AgentServerWithSecret,
  credentialId: string,
  options?: NetworkOptions & { apagar?: boolean },
): Promise<{ revogadaNoTerceiro: boolean } | null> {
  const { data, error } = await supabase
    .from("contact_mcp_credentials")
    .select(COLUMNS_OF_CREDENTIAL)
    .eq("organization_id", server.organizationId)
    .eq("server_id", server.id)
    .eq("id", credentialId)
    .is("revoked_at", null)
    .maybeSingle();
  if (error || !data) return null;
  const row = data as Record<string, unknown>;
  const version = Number(row.versao);
  const now = new Date().toISOString();
  const { data: won, error: errorOfClaim } = await supabase
    .from("contact_mcp_credentials")
    .update({
      ...clearedSecretColumns("access_token"),
      ...clearedSecretColumns("refresh_token"),
      version: version + 1,
      revoked_at: now,
      updated_at: now,
    })
    .eq("organization_id", server.organizationId)
    .eq("id", credentialId)
    .is("revoked_at", null)
    .eq("version", version)
    .select("id")
    .maybeSingle();
  if (errorOfClaim || !won) return null;

  const accessToken = decrypt("access_token", row);
  const revokedInThirdParty = accessToken
    ? await revokeAtProvider(server, { accessToken, refreshToken: decrypt("refresh_token", row) }, options)
    : false;
  if (options?.apagar) await deleteCredential(supabase, server.organizationId, credentialId);
  return { revogadaNoTerceiro: revokedInThirdParty };
}

/** O que a ficha do contato mostra: nunca o token. */
export interface ContactAccess {
  id: string;
  servidorId: string;
  servidorNome: string;
  agenteId: string;
  escopos: string[];
  desde: string;
  ultimoUso: string | null;
  revogarApos: string | null;
}

export async function listContactAccess(
  supabase: SupabaseClient,
  organizationId: string,
  contactId: string,
): Promise<ContactAccess[]> {
  const { data, error } = await supabase
    .from("contact_mcp_credentials")
    .select("id, servidor_id:server_id, escopos:scopes, criado_em:created_at, ultimo_uso_em:last_used_at, revogar_apos:revoke_after, ai_agent_mcp_servers(nome:name, agent_id)")
    .eq("organization_id", organizationId)
    .eq("contact_id", contactId)
    .is("revoked_at", null)
    .order("created_at", { ascending: false });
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
