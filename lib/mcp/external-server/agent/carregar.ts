/**
 * A carga dos servidores MCP DO AGENTE para um turno — a irmã de
 * `../carregar.ts` (o servidor compartilhado da organização), com o mesmo …
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { FetchLike } from "@modelcontextprotocol/sdk/shared/transport.js";

import { isModuleEnabled } from "@/lib/installation/modules";
import { logger } from "@/lib/logger";

import { outboundFetch, listServerTools, type RemoteTool } from "../chamada";
import { contactHeaders } from "../carregar";
import { connectionWriteAllowlist, readWriteAllowlist } from "../escrita-liberada";
import { selectedServers } from "../ids";
import { endpointHost } from "../registro";
import { TURN_DISCOVERY_TIMEOUT_MS } from "../tempos-do-turno";
import {
  turnReadyCredential,
  createAuthorizationRequest,
  markUsed,
  refreshCredential,
  type ContactCredential,
} from "./credencial";
import { serverHosts } from "./oauth";
import {
  readAgentServers,
  withoutSecret,
  type AgentServer,
  type AgentServerWithSecret,
} from "./registro";


export interface ReadyAgentServerForTurn {
  estado: "pronto";
  servidor: AgentServer;
  ferramentas: readonly RemoteTool[];
  /** Chamada: endpoint + credencial (chave do cadastro ou token do contato). */
  chamavel: { endpoint: string; chave: string | null };
  cabecalhos?: Readonly<Record<string, string>>;
  /** O contato a que a credencial/identidade está amarrada (turno com contato). */
  contato?: string;
  /** `fetch` de saída (guard anti-SSRF com os hosts do servidor; teste injeta o seu). */
  fetch: FetchLike;
  /**
   * Num 401 com token do contato: renova UMA vez e devolve o token novo, ou
   * `null` (o acesso caiu — o modelo é orientado a pedir de novo).
   */
  renovarAcesso?: () => Promise<string | null>;
  /** Gera o link de step-up (oauth) — mesmo da ferramenta sintética. */
  pedirAcesso?: (scopes?: readonly string[]) => Promise<{ link: string; expiraEm: Date } | null>;

  escritasLiberadas?: readonly string[];
}

/** Um servidor `oauth_por_contato` sem token válido para o contato do turno. */
export interface UnauthorizedAgentServer {
  estado: "sem_autorizacao";
  servidor: AgentServer;
  contato: string;
  pedirAcesso: (scopes?: readonly string[]) => Promise<{ link: string; expiraEm: Date } | null>;
}

export type AgentServerForTurn = ReadyAgentServerForTurn | UnauthorizedAgentServer;

export interface AgentLoadOptions {
  contatoDoTurno?: string;
  conversaDoTurno?: string;

  noAtendimento?: boolean;
  /** JUNTA DE TESTE: substitui o guard anti-SSRF em toda saída. */
  fetch?: FetchLike;
}

function isRefusalOfAuthentication(err: unknown): boolean {
  const code = (err as { code?: unknown } | null)?.code;
  return code === 401 || (err instanceof Error && /\b401\b/.test(err.message));
}

/**
 * Guarda o que um turno com token viu o servidor anunciar — só nome, descrição
 * e `readOnlyHint` — para o editor do agente oferecer a escolha. Fire-and-forget.
 */
function rememberToolsSeen(
  supabase: SupabaseClient,
  server: AgentServerWithSecret,
  tools: readonly RemoteTool[],
): void {
  if (!server.oauth) return;
  const seen = tools.slice(0, 200).map((f) => ({
    name: f.name,
    ...(f.description ? { description: f.description.slice(0, 500) } : {}),
    ...(f.somenteLeitura ? { somenteLeitura: true } : {}),
  }));
  const before = JSON.stringify(server.oauth.ferramentas_vistas ?? []);
  if (before === JSON.stringify(seen)) return;
  void supabase
    .from("ai_agent_mcp_servers")
    .update({ oauth_metadados: { ...server.oauth, ferramentas_vistas: seen } })
    .eq("organization_id", server.organizationId)
    .eq("id", server.id)
    .then(({ error }) => {
      if (error) logger.warn("nao foi possivel guardar as ferramentas vistas do servidor MCP", { error: error.message });
    });
}

async function loadOauth(
  supabase: SupabaseClient,
  server: AgentServerWithSecret,
  contact: string,
  options: AgentLoadOptions,
  writesReleased: readonly string[],
): Promise<AgentServerForTurn | null> {
  const fetch = options.fetch ?? outboundFetch(serverHosts(server.endpoint, server.oauth));
  const network = options.fetch ? { fetch: options.fetch } : {};
  const requestAccess = (scopes?: readonly string[]) =>
    createAuthorizationRequest(supabase, {
      servidor: server,
      contactId: contact,
      ...(options.conversaDoTurno ? { conversationId: options.conversaDoTurno } : {}),
      ...(scopes ? { escopos: scopes } : {}),
    });
  const withoutAuthorization: UnauthorizedAgentServer = {
    estado: "sem_autorizacao",
    servidor: withoutSecret(server),
    contato: contact,
    pedirAcesso: requestAccess,
  };
  if (!server.oauth || !server.oauthClientId) return null;

  let credential: ContactCredential | null = await turnReadyCredential(supabase, server, contact, network);
  if (!credential) return withoutAuthorization;

  const list = (token: string) =>
    listServerTools(
      { endpoint: server.endpoint, chave: token },
      { fetch, timeoutMs: TURN_DISCOVERY_TIMEOUT_MS },
    );

  let tools: RemoteTool[];
  try {
    tools = await list(credential.accessToken);
  } catch (err) {
    if (!isRefusalOfAuthentication(err)) {
      logger.warn("servidor MCP do agente nao respondeu — turno segue sem ele", {
        organization_id: server.organizationId,
        servidor_id: server.id,
        endpoint: endpointHost(server.endpoint),
        error: err instanceof Error ? err.message : String(err),
      });
      return null;
    }
    // 401 com token: renova uma vez e repete; falhou de novo = sem token.
    credential = await refreshCredential(supabase, server, contact, credential, network);
    if (!credential) return withoutAuthorization;
    try {
      tools = await list(credential.accessToken);
    } catch {
      return withoutAuthorization;
    }
  }

  void markUsed(supabase, server.organizationId, credential.id);
  rememberToolsSeen(supabase, server, tools);

  let current = credential;
  const ready: ReadyAgentServerForTurn = {
    estado: "pronto",
    servidor: withoutSecret(server),
    ferramentas: tools,
    chamavel: { endpoint: server.endpoint, chave: current.accessToken },
    contato: contact,
    fetch,
    pedirAcesso: requestAccess,
    escritasLiberadas: writesReleased,
    renovarAcesso: async () => {
      const newValue = await refreshCredential(supabase, server, contact, current, network);
      if (!newValue) return null;
      current = newValue;
      ready.chamavel = { endpoint: server.endpoint, chave: newValue.accessToken };
      return newValue.accessToken;
    },
  };
  return ready;
}

async function loadWithKey(
  supabase: SupabaseClient,
  server: AgentServerWithSecret,
  options: AgentLoadOptions,
  writesReleased: readonly string[],
): Promise<AgentServerForTurn | null> {
  if (server.modo === "chave_estatica" && !server.chave) return null;
  const contact = options.contatoDoTurno;


  if (contact && options.noAtendimento !== true) return null;
  const headers = contact
    ? await contactHeaders(supabase, server.organizationId, contact, options.conversaDoTurno)
    : undefined;
  if (headers === null) return null;
  const fetch = options.fetch ?? outboundFetch(server.endpoint);
  const key = server.modo === "chave_estatica" ? server.chave : null;
  try {
    const tools = await listServerTools(
      { endpoint: server.endpoint, chave: key },
      { fetch, timeoutMs: TURN_DISCOVERY_TIMEOUT_MS, ...(headers ? { cabecalhos: headers } : {}) },
    );
    if (tools.length === 0) return null;
    return {
      estado: "pronto",
      servidor: withoutSecret(server),
      ferramentas: tools,
      chamavel: { endpoint: server.endpoint, chave: key },
      fetch,
      escritasLiberadas: writesReleased,
      ...(contact && headers ? { contato: contact, cabecalhos: headers } : {}),
    };
  } catch (err) {
    logger.warn("servidor MCP do agente nao respondeu — turno segue sem ele", {
      organization_id: server.organizationId,
      servidor_id: server.id,
      endpoint: endpointHost(server.endpoint),
      error: err instanceof Error ? err.message : String(err),
    });
    return null;
  }
}


export async function loadAgentServersForTurn(
  supabase: SupabaseClient,
  organizationId: string,
  agentId: string,
  toolIds: readonly string[],
  options: AgentLoadOptions = {},
): Promise<AgentServerForTurn[]> {
  const chosen = selectedServers(toolIds);
  if (chosen.size === 0) return [];
  if (!(await isModuleEnabled(supabase, "mcp_por_agente"))) return [];
  const servers = (await readAgentServers(supabase, organizationId, agentId, { somenteAtivos: true })).filter(
    (s) => chosen.has(s.id),
  );


  const { data: organization } = await supabase
    .from("organizations")
    .select("settings")
    .eq("id", organizationId)
    .maybeSingle();
  const release = readWriteAllowlist((organization as { settings?: unknown } | null)?.settings);
  const payloads = await Promise.all(
    servers.map(async (server) => {
      try {
        const released = connectionWriteAllowlist(release, server.id);
        if (server.modo === "oauth_por_contato") {

          return options.contatoDoTurno
            ? await loadOauth(supabase, server, options.contatoDoTurno, options, released)
            : null;
        }
        return await loadWithKey(supabase, server, options, released);
      } catch (err) {
        logger.warn("carga do servidor MCP do agente falhou — turno segue sem ele", {
          organization_id: organizationId,
          servidor_id: server.id,
          error: err instanceof Error ? err.message : String(err),
        });
        return null;
      }
    }),
  );
  return payloads.filter((c): c is AgentServerForTurn => c !== null);
}
