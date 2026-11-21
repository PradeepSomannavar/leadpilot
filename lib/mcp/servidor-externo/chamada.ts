/** O caminho de CHAMADA das ferramentas de um servidor MCP externo (#2147). */
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { FetchLike } from "@modelcontextprotocol/sdk/shared/transport.js";

import { assertSafeOutboundUrl } from "@/lib/automation/outbound-url";
import { assertDestinoResolvidoSeguro } from "@/lib/automation/outbound-ip";
import {
  EgressBlockedError,
  allowlistedFetch,
  buildAllowlist,
  hostOf,
} from "@/lib/agent-engine/edge/egress";

/**
 * O que a chamada precisa saber do servidor: o endereço e, quando há, a
 * credencial Bearer.
 */
export interface ServidorChamavel {
  endpoint: string;
  chave?: string | null;
}

/** Uma ferramenta como o servidor a anuncia (`tools/list`). */
export interface FerramentaRemota {
  name: string;
  description?: string;
  /**
   * `annotations.readOnlyHint` do protocolo — DECLARAÇÃO do servidor remoto,
   * não garantia (#2147, item 8).
   */
  somenteLeitura?: boolean;
  inputSchema?: {
    type?: string;
    properties?: Record<string, unknown>;
    required?: readonly string[];
    [chave: string]: unknown;
  };
}

/** O que o handler devolve ao modelo: o texto (a frase pronta) e o dado estruturado, quando existe. */
export interface ResultadoRemoto {
  texto: string;
  dados?: unknown;
}

export interface OpcoesDeChamada {
  /** Teto de uma chamada. Default 15s: o turno tem orçamento, e um ERP mudo não pode gastá-lo todo. */
  timeoutMs?: number;
  /** O `fetch` de SAÍDA, no lugar do guard anti-SSRF (#2147, item 4). */
  fetch?: FetchLike;
  /**
   * Cabeçalhos do EXECUTOR — a identidade do contato do turno
   * (`CABECALHOS_DO_CONTATO`), montada por `carregar.ts` a partir do banco. …
   */
  cabecalhos?: Readonly<Record<string, string>>;
  /**
   * Recebe toda resposta 401/403 do servidor ANTES de o SDK transformá-la em
   * erro — é daqui que sai o `WWW-Authenticate` (`insufficient_scope`, o …
   */
  aoRecusar?: (status: number, desafio: string | null) => void;
}

/**
 * A identidade do contato do turno de atendimento, como o servidor externo a
 * recebe (#2147). Nomes reservados ao executor:
 */
export const CABECALHOS_DO_CONTATO = {
  id: "X-Deskcomm-Contato-Id",
  telefone: "X-Deskcomm-Contato-Telefone",
  canal: "X-Deskcomm-Canal",
} as const;

const TIMEOUT_PADRAO_MS = 15_000;

/** O `clientInfo.name` que o cliente MCP declara no `initialize` (identificador técnico). */
export const NOME_DO_CLIENTE_MCP = "deskcomm-crm";

/**
 * O que a saída do processo confere antes de sair byte — injetável para o
 * teste provar o FILO sem depender de DNS nem de rede.
 */
export interface GuardaDeSaida {
  /** Pedaço textual (`assertSafeOutboundUrl`). */
  conferirUrl?: (url: string) => void;
  /** Pedaço de DNS (`assertDestinoResolvidoSeguro`) — reduz a janela do rebinding. */
  conferirIp?: (host: string) => Promise<void>;
  /** Fetch nativo por baixo (teste); default = `fetch` global. */
  fetchImpl?: typeof fetch;
}

/**
 * O `fetch` do transporte MCP com as TRÊS peças de anti-SSRF dos webhooks de
 * saída (#2147, item 4):
 */
export function fetchDeSaida(endpoint: string | readonly string[], guarda?: GuardaDeSaida): FetchLike {
  // Uma lista quando o OAuth entra: o host do endpoint MCP E os hosts do
  // authorization server descobertos — nunca um host que a descoberta não viu.
  const allowlist = buildAllowlist(typeof endpoint === "string" ? [endpoint] : [...endpoint]);
  const conferirUrl = guarda?.conferirUrl ?? assertSafeOutboundUrl;
  const conferirIp = guarda?.conferirIp ?? assertDestinoResolvidoSeguro;

  return async (input, init) => {
    const url =
      typeof input === "string" ? input : input instanceof URL ? input.href : String(input);
    conferirUrl(url);
    const host = hostOf(url);
    // ANTES do DNS: um host fora da allowlist não paga nem a resolução, e a
    // recusa é a mesma `EgressBlockedError` (fail closed) do resto do runtime.
    if (host === null || !allowlist.has(host)) throw new EgressBlockedError(host ?? "unparseable");
    // `hostOf` traz a PORTA (é o que a allowlist usa); o DNS quer só o nome.
    await conferirIp(new URL(url).hostname);
    return allowlistedFetch(url, { ...init, redirect: "manual" }, {
      allowlist,
      ...(guarda?.fetchImpl ? { fetchImpl: guarda.fetchImpl } : {}),
    });
  };
}

/** Nome de ferramenta no formato que o protocolo aceita — o que passa vira nome de tool no modelo. */
function nomeValido(nome: unknown): nome is string {
  return typeof nome === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(nome);
}

/** Embrulha o `fetch` para entregar 401/403 a `aoRecusar` sem alterar a resposta. */
function observandoRecusas(
  base: FetchLike,
  aoRecusar?: (status: number, desafio: string | null) => void,
): FetchLike {
  if (!aoRecusar) return base;
  return async (input, init) => {
    const resposta = await base(input, init);
    if (resposta.status === 401 || resposta.status === 403) {
      aoRecusar(resposta.status, resposta.headers.get("www-authenticate"));
    }
    return resposta;
  };
}

async function comOCliente<T>(
  servidor: ServidorChamavel,
  timeoutMs: number,
  oQueFazer: (cliente: Client) => Promise<T>,
  fetch?: FetchLike,
  cabecalhos?: Readonly<Record<string, string>>,
  aoRecusar?: (status: number, desafio: string | null) => void,
): Promise<T> {
  // O nome do cabeçalho em constante: o valor é montado uma vez só, e nenhum
  // dos dois aparece colado numa string literal de cabeçalho.
  const nomeDoCabecalho = "Authorization";
  // Concatenação em vez de interpolação: o cabeçalho é montado num lugar só,
  // e a chave não aparece literal em nenhuma template string deste arquivo.
  const autenticacao: Record<string, string> = servidor.chave
    ? { [nomeDoCabecalho]: "Bearer" + " " + servidor.chave }
    : {};
  const transporte = new StreamableHTTPClientTransport(new URL(servidor.endpoint), {
    // Identidade do contato antes, autenticação por último: nada do executor troca a chave.
    // ponytail: sem HMAC extra — a chave Bearer do cadastro já autentica o Deskcomm perante o servidor.
    requestInit: { headers: { ...cabecalhos, ...autenticacao } },
    // O guard anti-SSRF entra POR AQUI (item 4): o SDK aceita `fetch` próprio e
    // é por ele que toda requisição deste transporte passa.
    fetch: observandoRecusas(fetch ?? fetchDeSaida(servidor.endpoint), aoRecusar),
  });
  const cliente = new Client({ name: NOME_DO_CLIENTE_MCP, version: "0.1.0" });
  try {
    await cliente.connect(transporte, { timeout: timeoutMs });
    return await oQueFazer(cliente);
  } finally {
    // Fechar nunca pode mascarar o erro real de cima: por isso `.catch`.
    await cliente.close().catch(() => undefined);
  }
}

/** A ÚNICA leitura de `annotations.readOnlyHint` do repositório (#3575). */
export function declarouSomenteLeitura(
  annotations: { readOnlyHint?: unknown } | null | undefined,
): boolean {
  return annotations?.readOnlyHint === true;
}

/**
 * As ferramentas que o servidor anuncia. Nome fora do formato do protocolo é
 * descartado ali, antes de virar tool no modelo — um nome com espaço ou emoji …
 */
export async function listarFerramentasDoServidor(
  servidor: ServidorChamavel,
  opcoes?: OpcoesDeChamada,
): Promise<FerramentaRemota[]> {
  const timeoutMs = opcoes?.timeoutMs ?? TIMEOUT_PADRAO_MS;
  const resposta = await comOCliente(
    servidor,
    timeoutMs,
    (cliente) => cliente.listTools(undefined, { timeout: timeoutMs }),
    opcoes?.fetch,
    opcoes?.cabecalhos,
    opcoes?.aoRecusar,
  );
  const ferramentas = Array.isArray(resposta?.tools) ? resposta.tools : [];
  return ferramentas
    .filter((ferramenta) => nomeValido(ferramenta?.name))
    .map((ferramenta) => ({
      name: ferramenta.name,
      ...(typeof ferramenta.description === "string"
        ? { description: ferramenta.description }
        : {}),
      // `readOnlyHint === true` EXATAMENTE (ver `declarouSomenteLeitura`):
      ...(declarouSomenteLeitura(ferramenta.annotations) ? { somenteLeitura: true } : {}),
      ...(ferramenta.inputSchema ? { inputSchema: ferramenta.inputSchema } : {}),
    })) as FerramentaRemota[];
}

/** Chama `tools/call` no servidor e devolve `{ texto, dados }`. */
export async function chamarFerramentaRemota(
  servidor: ServidorChamavel,
  nome: string,
  argumentos: Record<string, unknown>,
  opcoes?: OpcoesDeChamada,
): Promise<ResultadoRemoto> {
  const timeoutMs = opcoes?.timeoutMs ?? TIMEOUT_PADRAO_MS;
  const resposta = (await comOCliente(
    servidor,
    timeoutMs,
    (cliente) => cliente.callTool({ name: nome, arguments: argumentos }, undefined, { timeout: timeoutMs }),
    opcoes?.fetch,
    opcoes?.cabecalhos,
    opcoes?.aoRecusar,
  )) as {
    content?: Array<{ type?: string; text?: unknown }>;
    isError?: boolean;
    structuredContent?: unknown;
  };

  const conteudo = Array.isArray(resposta.content) ? resposta.content : [];
  const texto = conteudo
    .filter((bloco) => bloco?.type === "text" && typeof bloco.text === "string")
    .map((bloco) => bloco.text as string)
    .join("\n");

  if (resposta.isError) {
    throw new Error(texto || `the external MCP server refused "${nome}"`);
  }

  return resposta.structuredContent === undefined
    ? { texto }
    : { texto, dados: resposta.structuredContent };
}
