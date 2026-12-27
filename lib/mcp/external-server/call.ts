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

export interface CallableServer {
  endpoint: string;
  chave?: string | null;
}

export interface RemoteTool {
  name: string;
  description?: string;
  somenteLeitura?: boolean;
  inputSchema?: {
    type?: string;
    properties?: Record<string, unknown>;
    required?: readonly string[];
    [key: string]: unknown;
  };
}

export interface RemoteResult {
  texto: string;
  dados?: unknown;
}

export interface CallOptions {
  timeoutMs?: number;
  fetch?: FetchLike;
  cabecalhos?: Readonly<Record<string, string>>;
  aoRecusar?: (status: number, challenge: string | null) => void;
}

export const CONTACT_HEADERS = {
  id: "X-Deskcomm-Contato-Id",
  telefone: "X-Deskcomm-Contato-Telefone",
  canal: "X-Deskcomm-Canal",
} as const;

const TIMEOUT_DEFAULT_MS = 15_000;

export const MCP_CLIENT_NAME = "deskcomm-crm";

export interface OutputGuard {
  conferirUrl?: (url: string) => void;
  conferirIp?: (host: string) => Promise<void>;
  /** Fetch nativo por baixo (teste); default = `fetch` global. */
  fetchImpl?: typeof fetch;
}

export function outboundFetch(endpoint: string | readonly string[], guard?: OutputGuard): FetchLike {
  const allowlist = buildAllowlist(typeof endpoint === "string" ? [endpoint] : [...endpoint]);
  const checkUrl = guard?.conferirUrl ?? assertSafeOutboundUrl;
  const checkIp = guard?.conferirIp ?? assertSafeResolvedDestination;

  return async (input, init) => {
    const url =
      typeof input === "string" ? input : input instanceof URL ? input.href : String(input);
    checkUrl(url);
    const host = hostOf(url);
    if (host === null || !allowlist.has(host)) throw new EgressBlockedError(host ?? "unparseable");
    await checkIp(new URL(url).hostname);
    return allowlistedFetch(url, { ...init, redirect: "manual" }, {
      allowlist,
      ...(guard?.fetchImpl ? { fetchImpl: guard.fetchImpl } : {}),
    });
  };
}

function nameValid(name: unknown): name is string {
  return typeof name === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(name);
}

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
  server: CallableServer,
  timeoutMs: number,
  whatToDo: (customer: Client) => Promise<T>,
  fetch?: FetchLike,
  headers?: Readonly<Record<string, string>>,
  onRefuse?: (status: number, challenge: string | null) => void,
): Promise<T> {
  const nameOfHeader = "Authorization";
  const authentication: Record<string, string> = server.chave
    ? { [nameOfHeader]: "Bearer" + " " + server.chave }
    : {};
  const transport = new StreamableHTTPClientTransport(new URL(server.endpoint), {
    requestInit: { headers: { ...headers, ...authentication } },
    fetch: observingRefusals(fetch ?? outboundFetch(server.endpoint), onRefuse),
  });
  const customer = new Client({ name: MCP_CLIENT_NAME, version: "0.1.0" });
  try {
    await customer.connect(transport, { timeout: timeoutMs });
    return await whatToDo(customer);
  } finally {
    await customer.close().catch(() => undefined);
  }
}

export function declaredReadOnly(
  annotations: { readOnlyHint?: unknown } | null | undefined,
): boolean {
  return annotations?.readOnlyHint === true;
}

export async function listServerTools(
  server: CallableServer,
  options?: CallOptions,
): Promise<RemoteTool[]> {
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
      ...(declaredReadOnly(tool.annotations) ? { somenteLeitura: true } : {}),
      ...(tool.inputSchema ? { inputSchema: tool.inputSchema } : {}),
    })) as RemoteTool[];
}

/** Chama `tools/call` no servidor e devolve `{ texto, dados }`. */
export async function callRemoteTool(
  server: CallableServer,
  name: string,
  args: Record<string, unknown>,
  options?: CallOptions,
): Promise<RemoteResult> {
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
