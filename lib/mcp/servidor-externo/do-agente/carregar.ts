/**
 * A carga dos servidores MCP DO AGENTE para um turno — a irmã de
 * `../carregar.ts` (o servidor compartilhado da organização), com o mesmo …
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { FetchLike } from "@modelcontextprotocol/sdk/shared/transport.js";

import { isModuleEnabled } from "@/lib/instalacao/modulos";
import { logger } from "@/lib/logger";

import { fetchDeSaida, listarFerramentasDoServidor, type FerramentaRemota } from "../chamada";
import { cabecalhosDoContato } from "../carregar";
import { escritasLiberadasDaConexao, lerEscritaLiberada } from "../escrita-liberada";
import { servidoresEscolhidos } from "../ids";
import { hostDoEndpoint } from "../registro";
import { TIMEOUT_DA_DESCOBERTA_NO_TURNO_MS } from "../tempos-do-turno";
import {
  credencialProntaParaOTurno,
  criarPedidoDeAutorizacao,
  marcarUso,
  renovarCredencial,
  type CredencialDoContato,
} from "./credencial";
import { hostsDoServidor } from "./oauth";
import {
  lerServidoresDoAgente,
  semSegredo,
  type ServidorDoAgente,
  type ServidorDoAgenteComSegredo,
} from "./registro";


export interface ServidorDoAgenteProntoNoTurno {
  estado: "pronto";
  servidor: ServidorDoAgente;
  ferramentas: readonly FerramentaRemota[];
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
export interface ServidorDoAgenteSemAutorizacao {
  estado: "sem_autorizacao";
  servidor: ServidorDoAgente;
  contato: string;
  pedirAcesso: (scopes?: readonly string[]) => Promise<{ link: string; expiraEm: Date } | null>;
}

export type ServidorDoAgenteNoTurno = ServidorDoAgenteProntoNoTurno | ServidorDoAgenteSemAutorizacao;

export interface OpcoesDaCargaDoAgente {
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
  server: ServidorDoAgenteComSegredo,
  tools: readonly FerramentaRemota[],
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
  server: ServidorDoAgenteComSegredo,
  contact: string,
  options: OpcoesDaCargaDoAgente,
  writesReleased: readonly string[],
): Promise<ServidorDoAgenteNoTurno | null> {
  const fetch = options.fetch ?? fetchDeSaida(hostsDoServidor(server.endpoint, server.oauth));
  const network = options.fetch ? { fetch: options.fetch } : {};
  const requestAccess = (scopes?: readonly string[]) =>
    criarPedidoDeAutorizacao(supabase, {
      servidor: server,
      contactId: contact,
      ...(options.conversaDoTurno ? { conversationId: options.conversaDoTurno } : {}),
      ...(scopes ? { escopos: scopes } : {}),
    });
  const withoutAuthorization: ServidorDoAgenteSemAutorizacao = {
    estado: "sem_autorizacao",
    servidor: semSegredo(server),
    contato: contact,
    pedirAcesso: requestAccess,
  };
  if (!server.oauth || !server.oauthClientId) return null;

  let credential: CredencialDoContato | null = await credencialProntaParaOTurno(supabase, server, contact, network);
  if (!credential) return withoutAuthorization;

  const list = (token: string) =>
    listarFerramentasDoServidor(
      { endpoint: server.endpoint, chave: token },
      { fetch, timeoutMs: TIMEOUT_DA_DESCOBERTA_NO_TURNO_MS },
    );

  let tools: FerramentaRemota[];
  try {
    tools = await list(credential.accessToken);
  } catch (err) {
    if (!isRefusalOfAuthentication(err)) {
      logger.warn("servidor MCP do agente nao respondeu — turno segue sem ele", {
        organization_id: server.organizationId,
        servidor_id: server.id,
        endpoint: hostDoEndpoint(server.endpoint),
        error: err instanceof Error ? err.message : String(err),
      });
      return null;
    }
    // 401 com token: renova uma vez e repete; falhou de novo = sem token.
    credential = await renovarCredencial(supabase, server, contact, credential, network);
    if (!credential) return withoutAuthorization;
    try {
      tools = await list(credential.accessToken);
    } catch {
      return withoutAuthorization;
    }
  }

  void marcarUso(supabase, server.organizationId, credential.id);
  rememberToolsSeen(supabase, server, tools);

  let current = credential;
  const ready: ServidorDoAgenteProntoNoTurno = {
    estado: "pronto",
    servidor: semSegredo(server),
    ferramentas: tools,
    chamavel: { endpoint: server.endpoint, chave: current.accessToken },
    contato: contact,
    fetch,
    pedirAcesso: requestAccess,
    escritasLiberadas: writesReleased,
    renovarAcesso: async () => {
      const newValue = await renovarCredencial(supabase, server, contact, current, network);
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
  server: ServidorDoAgenteComSegredo,
  options: OpcoesDaCargaDoAgente,
  writesReleased: readonly string[],
): Promise<ServidorDoAgenteNoTurno | null> {
  if (server.modo === "chave_estatica" && !server.chave) return null;
  const contact = options.contatoDoTurno;


  if (contact && options.noAtendimento !== true) return null;
  const headers = contact
    ? await cabecalhosDoContato(supabase, server.organizationId, contact, options.conversaDoTurno)
    : undefined;
  if (headers === null) return null;
  const fetch = options.fetch ?? fetchDeSaida(server.endpoint);
  const key = server.modo === "chave_estatica" ? server.chave : null;
  try {
    const tools = await listarFerramentasDoServidor(
      { endpoint: server.endpoint, chave: key },
      { fetch, timeoutMs: TIMEOUT_DA_DESCOBERTA_NO_TURNO_MS, ...(headers ? { cabecalhos: headers } : {}) },
    );
    if (tools.length === 0) return null;
    return {
      estado: "pronto",
      servidor: semSegredo(server),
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
      endpoint: hostDoEndpoint(server.endpoint),
      error: err instanceof Error ? err.message : String(err),
    });
    return null;
  }
}


export async function carregarServidoresDoAgenteNoTurno(
  supabase: SupabaseClient,
  organizationId: string,
  agentId: string,
  toolIds: readonly string[],
  options: OpcoesDaCargaDoAgente = {},
): Promise<ServidorDoAgenteNoTurno[]> {
  const chosen = servidoresEscolhidos(toolIds);
  if (chosen.size === 0) return [];
  if (!(await isModuleEnabled(supabase, "mcp_por_agente"))) return [];
  const servers = (await lerServidoresDoAgente(supabase, organizationId, agentId, { somenteAtivos: true })).filter(
    (s) => chosen.has(s.id),
  );


  const { data: organization } = await supabase
    .from("organizations")
    .select("settings")
    .eq("id", organizationId)
    .maybeSingle();
  const release = lerEscritaLiberada((organization as { settings?: unknown } | null)?.settings);
  const payloads = await Promise.all(
    servers.map(async (server) => {
      try {
        const released = escritasLiberadasDaConexao(release, server.id);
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
  return payloads.filter((c): c is ServidorDoAgenteNoTurno => c !== null);
}
