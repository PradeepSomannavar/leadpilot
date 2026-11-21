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
const COLUNAS_DO_SEGREDO =
  "settings, mcp_externo_chave_encrypted, mcp_externo_chave_iv, mcp_externo_chave_tag";

/** O que o montador do turno recebe: a configuração e o que o servidor anunciou. */
export interface ServidorMcpExternoMontado {
  servidor: ServidorMcpExterno;
  ferramentas: readonly FerramentaRemota[];
  /**
   * JUNTA DE TESTE, o mesmo `fetchImpl` opcional que `allowlistedFetch` já
   * aceita:
   */
  fetch?: FetchLike;
  /**
   * O contato a que `cabecalhos` está amarrado. Presente só em turno com
   * contato e opção ligada — é por ele que `pickToolsFromMcp` deixa a leitura …
   */
  contato?: string;
  /** A identidade do contato (`CABECALHOS_DO_CONTATO`), lida do banco. */
  cabecalhos?: Readonly<Record<string, string>>;
  /**
   * As ferramentas de ESCRITA liberadas para ESTA conexão (#4445), já filtradas
   * de `organizations.settings.mcp_externo_escrita` por …
   */
  escritasLiberadas?: readonly string[];
}

export interface OpcoesDeCarga {
  /**
   * O CONTATO deste turno, quando há conversa. Presente sem `noAtendimento` =
   * nenhuma ferramenta remota é carregada (item 8, escolha (b)).
   */
  contatoDoTurno?: string;
  /** `ai_agents.config.mcp_externo_no_atendimento` do agente do turno. */
  noAtendimento?: boolean;
  /** A CONVERSA deste turno — de onde sai `X-Deskcomm-Canal`. */
  conversaDoTurno?: string;
  /** `fetch` de saída para a descoberta — teste stuba o ERP em `127.0.0.1`. */
  fetch?: FetchLike;
  /**
   * Teto da descoberta (`initialize` + `tools/list`). Ausente = o default do
   * cliente (15 s por passo).
   */
  timeoutMs?: number;
}

/** Canal como texto curto de banco — nada que quebre a linha do cabeçalho. */
const CANAL_VALIDO = /^[a-z_]{1,32}$/;

/**
 * Os cabeçalhos de identidade do contato, lidos do banco pelo id E pela
 * organização do turno.
 */
export async function cabecalhosDoContato(
  supabase: SupabaseClient,
  organizationId: string,
  contatoId: string,
  conversaId: string | undefined,
): Promise<Record<string, string> | null> {
  const { data, error } = await supabase
    .from("contacts")
    .select("id, phone_number")
    .eq("organization_id", organizationId)
    .eq("id", contatoId)
    .maybeSingle();
  const contato = data as { id?: unknown; phone_number?: unknown } | null;
  if (error || typeof contato?.id !== "string" || contato.id !== contatoId) {
    logger.warn("contato do turno nao resolvido — servidor MCP externo fica fora deste turno", {
      organization_id: organizationId,
      ...(error ? { error: error.message } : {}),
    });
    return null;
  }

  const cabecalhos: Record<string, string> = { [CABECALHOS_DO_CONTATO.id]: contato.id };
  const digitos =
    typeof contato.phone_number === "string" ? contato.phone_number.replace(/\D/g, "") : "";
  if (digitos !== "") cabecalhos[CABECALHOS_DO_CONTATO.telefone] = digitos;

  if (!conversaId) return cabecalhos;
  const { data: conversa } = await supabase
    .from("conversations")
    .select("channel")
    .eq("organization_id", organizationId)
    .eq("id", conversaId)
    .eq("contact_id", contatoId)
    .maybeSingle();
  const canal = (conversa as { channel?: unknown } | null)?.channel;
  if (typeof canal === "string" && CANAL_VALIDO.test(canal)) {
    cabecalhos[CABECALHOS_DO_CONTATO.canal] = canal;
  }
  return cabecalhos;
}

/**
 * `null` = não há servidor registrado, o turno tem contato sem a opção do
 * agente, o contato não resolveu, ou não deu para falar com o servidor.
 */
export async function carregarServidorMcpExterno(
  supabase: SupabaseClient,
  organizationId: string,
  opcoes?: OpcoesDeCarga,
): Promise<ServidorMcpExternoMontado | null> {
  // ESCOLHA (b), item 8 — antes de ler banco nem de pensar em rede. Sem a
  // opção do agente, um turno com conversa não monta ferramenta remota:
  if (opcoes?.contatoDoTurno && opcoes.noAtendimento !== true) return null;

  const { data, error } = await supabase
    .from("organizations")
    .select(COLUNAS_DO_SEGREDO)
    // SEMPRE o `organization_id` do run, nunca do corpo do pedido (item 2): a
    // mesma linha que a ação gravou é a única que este turno enxerga.
    .eq("id", organizationId)
    .maybeSingle();
  if (error) {
    logger.warn("nao foi possivel ler o registro do servidor MCP externo", {
      organization_id: organizationId,
      error: error.message,
    });
    return null;
  }

  const linha = data as {
    settings?: unknown;
    mcp_externo_chave_encrypted?: unknown;
    mcp_externo_chave_iv?: unknown;
    mcp_externo_chave_tag?: unknown;
  } | null;

  const endpoint = lerEndpointMcpExterno(linha?.settings);
  const chave = abrirChaveMcpExterno({
    mcp_externo_chave_encrypted: linha?.mcp_externo_chave_encrypted as string | undefined,
    mcp_externo_chave_iv: linha?.mcp_externo_chave_iv as string | undefined,
    mcp_externo_chave_tag: linha?.mcp_externo_chave_tag as string | undefined,
  });
  if (!endpoint || !chave) return null;
  const servidor: ServidorMcpExterno = { endpoint, chave };

  const contato = opcoes?.contatoDoTurno;
  const cabecalhos = contato
    ? await cabecalhosDoContato(supabase, organizationId, contato, opcoes?.conversaDoTurno)
    : undefined;
  if (cabecalhos === null) return null;

  try {
    const ferramentas = await listarFerramentasDoServidor(servidor, {
      ...(opcoes?.fetch ? { fetch: opcoes.fetch } : {}),
      ...(cabecalhos ? { cabecalhos } : {}),
      ...(opcoes?.timeoutMs !== undefined ? { timeoutMs: opcoes.timeoutMs } : {}),
    });
    if (ferramentas.length === 0) {
      logger.warn("servidor MCP externo registrado nao anunciou nenhuma ferramenta", {
        organization_id: organizationId,
        // SÓ o host: o endpoint pode trazer querystring de terceiros, e este
        // logger é lido por gente que não precisa ver segredo alheio (item 5).
        endpoint: hostDoEndpoint(endpoint),
      });
      return null;
    }
    // A liberação de ESCRITA (#4445) vem do MESMO jsonb, lida pela MESMA
    // linha da organização deste turno — lista explícita por conexão …
    const escritasLiberadas = escritasLiberadasDaConexao(
      lerEscritaLiberada(linha?.settings),
      CONEXAO_COMPARTILHADA,
    );
    return contato && cabecalhos
      ? { servidor, ferramentas, contato, cabecalhos, escritasLiberadas }
      : { servidor, ferramentas, escritasLiberadas };
  } catch (err) {
    logger.warn("servidor MCP externo registrado nao respondeu — turno segue sem as ferramentas dele", {
      organization_id: organizationId,
      endpoint: hostDoEndpoint(endpoint),
      error: err instanceof Error ? err.message : String(err),
    });
    return null;
  }
}

/**
 * A porta dos MONTADORES DE TURNO (`runAgent` e `buildMcpTurnTools`). Item 7 da
 * decisão: sem escolha `mcp_externo:*` no `tool_ids` do agente, NADA abre rede.
 */
export async function carregarServidorMcpExternoDoTurno(
  supabase: SupabaseClient,
  organizationId: string,
  toolIds: readonly string[],
  opcoes?: OpcoesDeCarga,
): Promise<ServidorMcpExternoMontado | null> {
  if (escolhasRemotas(toolIds).length === 0) return null;
  // O orçamento do TURNO, e não o do cadastro: descoberta de ERP mudo aqui
  // acontece ANTES do primeiro token, com o cliente esperando.
  return carregarServidorMcpExterno(supabase, organizationId, {
    ...opcoes,
    timeoutMs: opcoes?.timeoutMs ?? TIMEOUT_DA_DESCOBERTA_NO_TURNO_MS,
  });
}
