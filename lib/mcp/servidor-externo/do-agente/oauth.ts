/**
 * OAuth 2.1 + PKCE de um servidor MCP externo, conforme a especificação de
 * autorização do MCP (2025-06-18):
 */
import { randomBytes } from "node:crypto";

import { checkResourceAllowed } from "@modelcontextprotocol/sdk/shared/auth-utils.js";
import type { FetchLike } from "@modelcontextprotocol/sdk/shared/transport.js";
import { z } from "zod";

import { codeChallengeS256, generateCodeVerifier } from "@/lib/ai/pontos/pkce-da-assinatura";

import { NOME_DO_CLIENTE_MCP, fetchDeSaida } from "../chamada";
import type { MetadadosOauth } from "./registro";

export type CodigoDeErroOauth =
  | "descoberta_falhou"
  | "sem_s256"
  | "metadados_divergentes"
  | "sem_cliente"
  | "registro_falhou"
  | "invalid_grant"
  | "recusado"
  | "rede";

export class ErroDeOauth extends Error {
  override readonly name = "ErroDeOauth";
  constructor(readonly codigo: CodigoDeErroOauth) {
    super(`oauth:${codigo}`);
  }
}

export interface OpcoesDeRede {
  /** JUNTA DE TESTE — substitui o guard anti-SSRF. Produção nunca passa. */
  fetch?: FetchLike;
  timeoutMs?: number;
}

const TIMEOUT_DEFAULT_MS = 10_000;
/** Teto do corpo JSON de qualquer resposta OAuth (metadados, registro, token). */
export const TETO_DO_CORPO_BYTES = 64 * 1024;

function output(urls: readonly string[], options?: OpcoesDeRede): FetchLike {
  return options?.fetch ?? fetchDeSaida(urls);
}


async function request(
  url: string,
  init: RequestInit,
  options?: OpcoesDeRede,
): Promise<Response> {
  try {
    return await output([url], options)(url, {
      ...init,
      signal: AbortSignal.timeout(options?.timeoutMs ?? TIMEOUT_DEFAULT_MS),
    });
  } catch {
    throw new ErroDeOauth("rede");
  }
}


async function json(response: Response): Promise<unknown> {
  const declared = Number(response.headers.get("content-length") ?? "0");
  const reader = response.body?.getReader();
  if (!reader) return null;
  if (declared > TETO_DO_CORPO_BYTES) {
    await reader.cancel().catch(() => undefined);
    return null;
  }
  const pieces: Uint8Array[] = [];
  let received = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      received += value.byteLength;
      if (received > TETO_DO_CORPO_BYTES) {
        await reader.cancel().catch(() => undefined);
        return null;
      }
      pieces.push(value);
    }
    return JSON.parse(Buffer.concat(pieces).toString("utf8"));
  } catch {
    return null;
  }
}



/** O valor de um parâmetro do `WWW-Authenticate` (`resource_metadata`, `scope`, `error`). */
export function parametroDoDesafio(challenge: string | null, name: string): string | null {
  if (!challenge) return null;
  const re = new RegExp(`(?:^|[\\s,])${name}\\s*=\\s*(?:"([^"]*)"|([^\\s,]+))`, "i");
  const m = challenge.match(re);
  return m ? (m[1] ?? m[2] ?? null) : null;
}

const ResourceProtectedSchema = z.object({
  resource: z.url().optional(),
  authorization_servers: z.array(z.url()).min(1),
  scopes_supported: z.array(z.string()).optional(),
});

const ServerOfAuthorizationSchema = z.object({
  issuer: z.url().optional(),
  authorization_endpoint: z.url(),
  token_endpoint: z.url(),
  registration_endpoint: z.url().optional(),
  revocation_endpoint: z.url().optional(),
  scopes_supported: z.array(z.string()).optional(),
  code_challenge_methods_supported: z.array(z.string()).optional(),
  token_endpoint_auth_methods_supported: z.array(z.string()).optional(),
});


function candidatesOfResourceProtected(endpoint: string): string[] {
  const u = new URL(endpoint);
  const path = u.pathname === "/" ? "" : u.pathname.replace(/\/$/, "");
  const list = [`${u.origin}/.well-known/oauth-protected-resource${path}`];
  if (path !== "") list.push(`${u.origin}/.well-known/oauth-protected-resource`);
  return list;
}


function candidatesOfServerOfAuthorization(issuer: string): string[] {
  const u = new URL(issuer);
  const path = u.pathname === "/" ? "" : u.pathname.replace(/\/$/, "");
  return [
    `${u.origin}/.well-known/oauth-authorization-server${path}`,
    `${u.origin}/.well-known/openid-configuration${path}`,
    ...(path !== "" ? [`${u.origin}${path}/.well-known/openid-configuration`] : []),
  ];
}


function identifierNormalized(u: string): string {
  return new URL(u).href.replace(/\/+$/, "");
}

async function firstThatRespond<T>(
  urls: readonly string[],
  schema: z.ZodType<T>,
  options?: OpcoesDeRede,
): Promise<T | null> {
  for (const url of urls) {
    let response: Response;
    try {
      response = await request(url, { method: "GET", headers: { Accept: "application/json" } }, options);
    } catch {
      continue;
    }
    if (!response.ok) continue;
    const read = schema.safeParse(await json(response));
    if (read.success) return read.data;
  }
  return null;
}

/** Pergunta ao endpoint MCP, sem token, onde mora o authorization server. */
async function urlsOfResourceProtected(endpoint: string, options?: OpcoesDeRede): Promise<string[]> {
  const candidates = candidatesOfResourceProtected(endpoint);
  try {
    const response = await request(
      endpoint,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "initialize",
          params: {
            protocolVersion: "2025-06-18",
            capabilities: {},
            clientInfo: { name: NOME_DO_CLIENTE_MCP, version: "0.1.0" },
          },
        }),
      },
      options,
    );
    const specified = parametroDoDesafio(response.headers.get("www-authenticate"), "resource_metadata");
    if (specified) return [specified, ...candidates];
  } catch {
    // Endpoint mudo: os `.well-known` ainda podem responder.
  }
  return candidates;
}


export async function descobrir(
  endpoint: string,
  options?: OpcoesDeRede,
): Promise<Omit<MetadadosOauth, "cliente_dinamico" | "descoberto_em" | "ferramentas_vistas"> & {
  metodosDeAutenticacaoNoToken: string[];
}> {
  const resource = await firstThatRespond(
    await urlsOfResourceProtected(endpoint, options),
    ResourceProtectedSchema,
    options,
  );
  if (!resource) throw new ErroDeOauth("descoberta_falhou");


  if (
    resource.resource &&
    !checkResourceAllowed({
      requestedResource: identifierNormalized(endpoint),
      configuredResource: identifierNormalized(resource.resource),
    })
  ) {
    throw new ErroDeOauth("metadados_divergentes");
  }
  const issuer = resource.authorization_servers[0]!;
  const as = await firstThatRespond(candidatesOfServerOfAuthorization(issuer), ServerOfAuthorizationSchema, options);
  if (!as) throw new ErroDeOauth("descoberta_falhou");

  if (as.issuer && identifierNormalized(as.issuer) !== identifierNormalized(issuer)) {
    throw new ErroDeOauth("metadados_divergentes");
  }
  if (!(as.code_challenge_methods_supported ?? []).includes("S256")) throw new ErroDeOauth("sem_s256");

  return {
    recurso: resource.resource ?? endpoint,
    emissor: issuer,
    authorization_endpoint: as.authorization_endpoint,
    token_endpoint: as.token_endpoint,
    ...(as.registration_endpoint ? { registration_endpoint: as.registration_endpoint } : {}),
    ...(as.revocation_endpoint ? { revocation_endpoint: as.revocation_endpoint } : {}),
    escopos_suportados: resource.scopes_supported ?? as.scopes_supported ?? [],
    metodosDeAutenticacaoNoToken: as.token_endpoint_auth_methods_supported ?? [],
  };
}

/**
 * Os hosts com que este servidor pode falar: o MCP e os do authorization server
 * descobertos.
 */
export function hostsDoServidor(endpoint: string, m: MetadadosOauth | null): string[] {
  const urls = [endpoint];
  if (m) urls.push(m.authorization_endpoint, m.token_endpoint, m.registration_endpoint ?? "", m.revocation_endpoint ?? "");
  return [...new Set(urls.filter(Boolean).map((u) => new URL(u).host))];
}



const ResponseOfRegistrationSchema = z.object({ client_id: z.string().min(1) });

/** Cliente PÚBLICO (`token_endpoint_auth_method: none`) — o PKCE é a prova. */
export async function registrarCliente(
  registrationEndpoint: string,
  entry: { redirectUri: string; nomeDoCliente: string; escopos: readonly string[] },
  options?: OpcoesDeRede,
): Promise<string> {
  const response = await request(
    registrationEndpoint,
    {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({
        redirect_uris: [entry.redirectUri],
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
        token_endpoint_auth_method: "none",
        client_name: entry.nomeDoCliente.slice(0, 120),
        ...(entry.escopos.length > 0 ? { scope: entry.escopos.join(" ") } : {}),
      }),
    },
    options,
  );
  if (!response.ok) throw new ErroDeOauth("registro_falhou");
  const read = ResponseOfRegistrationSchema.safeParse(await json(response));
  if (!read.success) throw new ErroDeOauth("registro_falhou");
  return read.data.client_id;
}




export function novoState(): string {
  return randomBytes(32).toString("base64url");
}

export { generateCodeVerifier, codeChallengeS256 };

export function montarUrlDeAutorizacao(entry: {
  authorizationEndpoint: string;
  clientId: string;
  redirectUri: string;
  state: string;
  codeVerifier: string;
  escopos: readonly string[];
  recurso: string;
}): string {
  const url = new URL(entry.authorizationEndpoint);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", entry.clientId);
  url.searchParams.set("redirect_uri", entry.redirectUri);
  url.searchParams.set("state", entry.state);
  url.searchParams.set("code_challenge", codeChallengeS256(entry.codeVerifier));
  url.searchParams.set("code_challenge_method", "S256");
  if (entry.escopos.length > 0) url.searchParams.set("scope", entry.escopos.join(" "));
  url.searchParams.set("resource", entry.recurso);
  return url.toString();
}

// ─── Token ───────────────────────────────────────────────────────────────────

const ResponseOfTokenSchema = z.object({
  access_token: z.string().min(1).max(16_384),
  token_type: z.string().refine((t) => t.toLowerCase() === "bearer"),
  expires_in: z.coerce.number().int().positive().optional(),
  refresh_token: z.string().min(1).max(16_384).optional(),
  scope: z.string().optional(),
});

export interface TokensDoContato {
  accessToken: string;
  refreshToken: string | null;
  expiraEm: Date | null;
  escopos: string[];
}

export interface ClienteOauth {
  tokenEndpoint: string;
  clientId: string;
  clientSecret?: string | null;
  /** `token_endpoint_auth_methods_supported` do AS — decide basic × post. */
  metodos?: readonly string[];
  recurso: string;
}

function bodyAndHeaders(
  customer: ClienteOauth,
  fields: Record<string, string>,
): { body: string; headers: Record<string, string> } {
  const params = new URLSearchParams({ ...fields, resource: customer.recurso });
  const headers: Record<string, string> = {
    "Content-Type": "application/x-www-form-urlencoded",
    Accept: "application/json",
  };
  // O AS diz que só aceita cliente público (`none`)? Então segredo não sai, nem

  const methods = customer.metodos ?? [];
  const acceptsSecret =
    methods.length === 0 || methods.includes("client_secret_basic") || methods.includes("client_secret_post");
  if (customer.clientSecret && acceptsSecret) {
    const onlyPost = (customer.metodos ?? []).includes("client_secret_post") &&
      !(customer.metodos ?? []).includes("client_secret_basic");
    if (onlyPost) {
      params.set("client_id", customer.clientId);
      params.set("client_secret", customer.clientSecret);
    } else {
      const pair = `${encodeURIComponent(customer.clientId)}:${encodeURIComponent(customer.clientSecret)}`;
      headers.Authorization = "Basic" + " " + Buffer.from(pair).toString("base64");
    }
  } else {
    params.set("client_id", customer.clientId);
  }
  return { body: params.toString(), headers };
}

async function requestToken(
  customer: ClienteOauth,
  fields: Record<string, string>,
  scopesPrevious: readonly string[],
  options?: OpcoesDeRede,
): Promise<TokensDoContato> {
  const { body, headers } = bodyAndHeaders(customer, fields);
  const response = await request(customer.tokenEndpoint, { method: "POST", headers, body }, options);
  const bodyLocal = await json(response);
  if (!response.ok) {
    const error = (bodyLocal as { error?: unknown } | null)?.error;
    throw new ErroDeOauth(error === "invalid_grant" ? "invalid_grant" : "recusado");
  }
  const read = ResponseOfTokenSchema.safeParse(bodyLocal);
  if (!read.success) throw new ErroDeOauth("recusado");
  return {
    accessToken: read.data.access_token,
    refreshToken: read.data.refresh_token ?? null,
    expiraEm: read.data.expires_in ? new Date(Date.now() + read.data.expires_in * 1000) : null,
    escopos: read.data.scope ? read.data.scope.split(/\s+/).filter(Boolean) : [...scopesPrevious],
  };
}

export function trocarCodigo(
  customer: ClienteOauth,
  entry: { code: string; codeVerifier: string; redirectUri: string; escopos: readonly string[] },
  options?: OpcoesDeRede,
): Promise<TokensDoContato> {
  return requestToken(
    customer,
    {
      grant_type: "authorization_code",
      code: entry.code,
      code_verifier: entry.codeVerifier,
      redirect_uri: entry.redirectUri,
    },
    entry.escopos,
    options,
  );
}

/** Renova. Sem `refresh_token` novo na resposta, o antigo continua valendo (RFC 6749 §6). */
export async function renovar(
  customer: ClienteOauth,
  refreshToken: string,
  scopes: readonly string[],
  options?: OpcoesDeRede,
): Promise<TokensDoContato> {
  const newValues = await requestToken(customer, { grant_type: "refresh_token", refresh_token: refreshToken }, scopes, options);
  return newValues.refreshToken ? newValues : { ...newValues, refreshToken };
}

/**
 * RFC 7009 — melhor esforço. `true` quando o AS confirmou (200), `false` em
 * qualquer outro desfecho; quem chama apaga o token local de qualquer jeito.
 */
export async function revogar(
  customer: Omit<ClienteOauth, "tokenEndpoint"> & { revocationEndpoint: string },
  token: string,
  hint: "refresh_token" | "access_token",
  options?: OpcoesDeRede,
): Promise<boolean> {
  const { body, headers } = bodyAndHeaders(
    { ...customer, tokenEndpoint: customer.revocationEndpoint },
    { token, token_type_hint: hint },
  );
  try {
    const response = await request(customer.revocationEndpoint, { method: "POST", headers, body }, options);
    return response.ok;
  } catch {
    return false;
  }
}
