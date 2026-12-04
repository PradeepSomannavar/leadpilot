/**
 * A ponte entre o REGISTRO (jsonb + colunas cifradas) e o TURNO: lê, descobre
 * e devolve pronto para `pickToolsFromMcp` montar (#2147).
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { FetchLike } from "@modelcontextprotocol/sdk/shared/transport.js";

import { logger } from "@/lib/logger";
import {
  CABECALHOS_DO_CONTATO,
  listarFerramentasDoServidor,
  type FerramentaRemota,
} from "./chamada";
import { escolhasRemotas } from "./ids";
import {
  CONEXAO_COMPARTILHADA,
  escritasLiberadasDaConexao,
  lerEscritaLiberada,
} from "./escrita-liberada";
import { TIMEOUT_DA_DESCOBERTA_NO_TURNO_MS } from "./tempos-do-turno";
import { hostDoEndpoint, lerEndpointMcpExterno, type ServidorMcpExterno } from "./registro";
import { abrirChaveMcpExterno } from "./segredo";

/** Colunas que saem do jsonb porque a RLS entregava a chave a todo membro. */
const COLUMNS_OF_SECRET =
  "settings, mcp_externo_chave_encrypted, mcp_externo_chave_iv, mcp_externo_chave_tag";


export interface ServidorMcpExternoMontado {
  servidor: ServidorMcpExterno;
  ferramentas: readonly FerramentaRemota[];
  /**
   * JUNTA DE TESTE, o mesmo `fetchImpl` opcional que `allowlistedFetch` já
   * aceita:
   */
  fetch?: FetchLike;

  contato?: string;

  cabecalhos?: Readonly<Record<string, string>>;

  escritasLiberadas?: readonly string[];
}

export interface OpcoesDeCarga {

  contatoDoTurno?: string;

  noAtendimento?: boolean;

  conversaDoTurno?: string;

  fetch?: FetchLike;

  timeoutMs?: number;
}


const CHANNEL_VALID = /^[a-z_]{1,32}$/;

/**
 * Os cabeçalhos de identidade do contato, lidos do banco pelo id E pela
 * organização do turno.
 */
export async function cabecalhosDoContato(
  supabase: SupabaseClient,
  organizationId: string,
  contactId: string,
  conversationId: string | undefined,
): Promise<Record<string, string> | null> {
  const { data, error } = await supabase
    .from("contacts")
    .select("id, phone_number")
    .eq("organization_id", organizationId)
    .eq("id", contactId)
    .maybeSingle();
  const contact = data as { id?: unknown; phone_number?: unknown } | null;
  if (error || typeof contact?.id !== "string" || contact.id !== contactId) {
    logger.warn("contato do turno nao resolvido — servidor MCP externo fica fora deste turno", {
      organization_id: organizationId,
      ...(error ? { error: error.message } : {}),
    });
    return null;
  }

  const headers: Record<string, string> = { [CABECALHOS_DO_CONTATO.id]: contact.id };
  const digits =
    typeof contact.phone_number === "string" ? contact.phone_number.replace(/\D/g, "") : "";
  if (digits !== "") headers[CABECALHOS_DO_CONTATO.telefone] = digits;

  if (!conversationId) return headers;
  const { data: conversation } = await supabase
    .from("conversations")
    .select("channel")
    .eq("organization_id", organizationId)
    .eq("id", conversationId)
    .eq("contact_id", contactId)
    .maybeSingle();
  const channel = (conversation as { channel?: unknown } | null)?.channel;
  if (typeof channel === "string" && CHANNEL_VALID.test(channel)) {
    headers[CABECALHOS_DO_CONTATO.canal] = channel;
  }
  return headers;
}


export async function carregarServidorMcpExterno(
  supabase: SupabaseClient,
  organizationId: string,
  options?: OpcoesDeCarga,
): Promise<ServidorMcpExternoMontado | null> {


  if (options?.contatoDoTurno && options.noAtendimento !== true) return null;

  const { data, error } = await supabase
    .from("organizations")
    .select(COLUMNS_OF_SECRET)
    // SEMPRE o `organization_id` do run, nunca do corpo do pedido (item 2): a

    .eq("id", organizationId)
    .maybeSingle();
  if (error) {
    logger.warn("nao foi possivel ler o registro do servidor MCP externo", {
      organization_id: organizationId,
      error: error.message,
    });
    return null;
  }

  const row = data as {
    settings?: unknown;
    mcp_externo_chave_encrypted?: unknown;
    mcp_externo_chave_iv?: unknown;
    mcp_externo_chave_tag?: unknown;
  } | null;

  const endpoint = lerEndpointMcpExterno(row?.settings);
  const key = abrirChaveMcpExterno({
    mcp_externo_chave_encrypted: row?.mcp_externo_chave_encrypted as string | undefined,
    mcp_externo_chave_iv: row?.mcp_externo_chave_iv as string | undefined,
    mcp_externo_chave_tag: row?.mcp_externo_chave_tag as string | undefined,
  });
  if (!endpoint || !key) return null;
  const server: ServidorMcpExterno = { endpoint, chave: key };

  const contact = options?.contatoDoTurno;
  const headers = contact
    ? await cabecalhosDoContato(supabase, organizationId, contact, options?.conversaDoTurno)
    : undefined;
  if (headers === null) return null;

  try {
    const tools = await listarFerramentasDoServidor(server, {
      ...(options?.fetch ? { fetch: options.fetch } : {}),
      ...(headers ? { cabecalhos: headers } : {}),
      ...(options?.timeoutMs !== undefined ? { timeoutMs: options.timeoutMs } : {}),
    });
    if (tools.length === 0) {
      logger.warn("servidor MCP externo registrado nao anunciou nenhuma ferramenta", {
        organization_id: organizationId,

        // logger é lido por gente que não precisa ver segredo alheio (item 5).
        endpoint: hostDoEndpoint(endpoint),
      });
      return null;
    }

    // linha da organização deste turno — lista explícita por conexão …
    const writesReleased = escritasLiberadasDaConexao(
      lerEscritaLiberada(row?.settings),
      CONEXAO_COMPARTILHADA,
    );
    return contact && headers
      ? { servidor: server, ferramentas: tools, contato: contact, cabecalhos: headers, escritasLiberadas: writesReleased }
      : { servidor: server, ferramentas: tools, escritasLiberadas: writesReleased };
  } catch (err) {
    logger.warn("servidor MCP externo registrado nao respondeu — turno segue sem as ferramentas dele", {
      organization_id: organizationId,
      endpoint: hostDoEndpoint(endpoint),
      error: err instanceof Error ? err.message : String(err),
    });
    return null;
  }
}


export async function carregarServidorMcpExternoDoTurno(
  supabase: SupabaseClient,
  organizationId: string,
  toolIds: readonly string[],
  options?: OpcoesDeCarga,
): Promise<ServidorMcpExternoMontado | null> {
  if (escolhasRemotas(toolIds).length === 0) return null;

  // acontece ANTES do primeiro token, com o cliente esperando.
  return carregarServidorMcpExterno(supabase, organizationId, {
    ...options,
    timeoutMs: options?.timeoutMs ?? TIMEOUT_DA_DESCOBERTA_NO_TURNO_MS,
  });
}
