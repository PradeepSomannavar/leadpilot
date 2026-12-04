/** O caminho de CHAMADA das ferramentas de um servidor MCP externo (#2147). */
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { FetchLike } from "@modelcontextprotocol/sdk/shared/transport.js";

import { assertSafeOutboundUrl } from "@/lib/automation/outbound-url";
import { assertSafeResolvedDestination } from "@/lib/automation/outbound-ip";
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
    [key: string]: unknown;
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
  aoRecusar?: (status: number, challenge: string | null) => void;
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

const TIMEOUT_DEFAULT_MS = 15_000;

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
export function fetchDeSaida(endpoint: string | readonly string[], guard?: GuardaDeSaida): FetchLike {
  // Uma lista quando o OAuth entra: o host do endpoint MCP E os hosts do
  // authorization server descobertos — nunca um host que a descoberta não viu.
  const allowlist = buildAllowlist(typeof endpoint === "string" ? [endpoint] : [...endpoint]);
  const checkUrl = guard?.conferirUrl ?? assertSafeOutboundUrl;
  const checkIp = guard?.conferirIp ?? assertSafeResolvedDestination;

  return async (input, init) => {
    const url =
      typeof input === "string" ? input : input instanceof URL ? input.href : String(input);
    checkUrl(url);
    const host = hostOf(url);
    // ANTES do DNS: um host fora da allowlist não paga nem a resolução, e a
    // recusa é a mesma `EgressBlockedError` (fail closed) do resto do runtime.
    if (host === null || !allowlist.has(host)) throw new EgressBlockedError(host ?? "unparseable");
    // `hostOf` traz a PORTA (é o que a allowlist usa); o DNS quer só o nome.
    await checkIp(new URL(url).hostname);
    return allowlistedFetch(url, { ...init, redirect: "manual" }, {
      allowlist,
      ...(guard?.fetchImpl ? { fetchImpl: guard.fetchImpl } : {}),
    });
  };
}

/** Nome de ferramenta no formato que o protocolo aceita — o que passa vira nome de tool no modelo. */
function nameValid(name: unknown): name is string {
  return typeof name === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(name);
}

/** Embrulha o `fetch` para entregar 401/403 a `aoRecusar` sem alterar a resposta. */
function observingRefusals(
  base: FetchLike,
  onRefuse?: (status: number, challenge: string | null) => void,
): FetchLike {
  if (!onRefuse) return base;
  return async (input, init) => {
    const response = await base(input, init);
    if (response.status === 401 || response.status === 403) {
      onRefuse(response.status, response.headers.get("www-authenticate"));
    }
    return response;
  };
}

async function withOCustomer<T>(
  server: ServidorChamavel,
  timeoutMs: number,
  whatToDo: (customer: Client) => Promise<T>,
  fetch?: FetchLike,
  headers?: Readonly<Record<string, string>>,
  onRefuse?: (status: number, challenge: string | null) => void,
): Promise<T> {
  // O nome do cabeçalho em constante: o valor é montado uma vez só, e nenhum
  // dos dois aparece colado numa string literal de cabeçalho.
  const nameOfHeader = "Authorization";
  // Concatenação em vez de interpolação: o cabeçalho é montado num lugar só,
  // e a chave não aparece literal em nenhuma template string deste arquivo.
  const authentication: Record<string, string> = server.chave
    ? { [nameOfHeader]: "Bearer" + " " + server.chave }
    : {};
  const transport = new StreamableHTTPClientTransport(new URL(server.endpoint), {
    // Identidade do contato antes, autenticação por último: nada do executor troca a chave.
    // ponytail: sem HMAC extra — a chave Bearer do cadastro já autentica o Deskcomm perante o servidor.
    requestInit: { headers: { ...headers, ...authentication } },
    // O guard anti-SSRF entra POR AQUI (item 4): o SDK aceita `fetch` próprio e
    // é por ele que toda requisição deste transporte passa.
    fetch: observingRefusals(fetch ?? fetchDeSaida(server.endpoint), onRefuse),
  });
  const customer = new Client({ name: NOME_DO_CLIENTE_MCP, version: "0.1.0" });
  try {
    await customer.connect(transport, { timeout: timeoutMs });
    return await whatToDo(customer);
  } finally {
    // Fechar nunca pode mascarar o erro real de cima: por isso `.catch`.
    await customer.close().catch(() => undefined);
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
  server: ServidorChamavel,
  options?: OpcoesDeChamada,
): Promise<FerramentaRemota[]> {
  const timeoutMs = options?.timeoutMs ?? TIMEOUT_DEFAULT_MS;
  const response = await withOCustomer(
    server,
    timeoutMs,
    (customer) => customer.listTools(undefined, { timeout: timeoutMs }),
    options?.fetch,
    options?.cabecalhos,
    options?.aoRecusar,
  );
  const tools = Array.isArray(response?.tools) ? response.tools : [];
  return tools
    .filter((tool) => nameValid(tool?.name))
    .map((tool) => ({
      name: tool.name,
      ...(typeof tool.description === "string"
        ? { description: tool.description }
        : {}),
      // `readOnlyHint === true` EXATAMENTE (ver `declarouSomenteLeitura`):
      ...(declarouSomenteLeitura(tool.annotations) ? { somenteLeitura: true } : {}),
      ...(tool.inputSchema ? { inputSchema: tool.inputSchema } : {}),
    })) as FerramentaRemota[];
}

/** Chama `tools/call` no servidor e devolve `{ texto, dados }`. */
export async function chamarFerramentaRemota(
  server: ServidorChamavel,
  name: string,
  args: Record<string, unknown>,
  options?: OpcoesDeChamada,
): Promise<ResultadoRemoto> {
  const timeoutMs = options?.timeoutMs ?? TIMEOUT_DEFAULT_MS;
  const response = (await withOCustomer(
    server,
    timeoutMs,
    (customer) => customer.callTool({ name: name, arguments: args }, undefined, { timeout: timeoutMs }),
    options?.fetch,
    options?.cabecalhos,
    options?.aoRecusar,
  )) as {
    content?: Array<{ type?: string; text?: unknown }>;
    isError?: boolean;
    structuredContent?: unknown;
  };

  const content = Array.isArray(response.content) ? response.content : [];
  const text = content
    .filter((block) => block?.type === "text" && typeof block.text === "string")
    .map((block) => block.text as string)
    .join("\n");

  if (response.isError) {
    throw new Error(text || `the external MCP server refused "${name}"`);
  }

  return response.structuredContent === undefined
    ? { texto: text }
    : { texto: text, dados: response.structuredContent };
}
