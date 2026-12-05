
import { createHash, randomBytes, randomUUID } from "node:crypto";

export const SIWC_DYNAMIC_CLIENT = "dynamic_agent_client";
export const SIWC_RESOURCE = "https://api.openai.com/v1";
export const AUTHORIZATION_ENDPOINT = "https://auth.openai.com/api/accounts/authorize";
export const TOKEN_ENDPOINT = "https://auth.openai.com/api/accounts/oauth/token";
export const JWKS_ENDPOINT = "https://auth.openai.com/.well-known/jwks.json";
export const SIWC_REDIRECT_URI = "http://127.0.0.1:1455/auth/callback";
export const SIWC_SCOPE = "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct";
export const SIWC_CLIENT_NAME = "DeskcommCRM";
export const SIWC_HOST_KEY = "OPENAI_SIWC_EXT_AGENT_HOST_ID";


export interface CodexTokens {
  access_token: string;
  refresh_token: string;
  client_id?: string;
  id_token?: string;
  subject?: string;
  email?: string;
  scopes?: string[];
  ext_agent_host_id?: string;
  token_type?: string;

  expires_at: number | null;

  proxima_renovacao_em?: number | null;
}

export type TokenFetch = (url: string, init?: RequestInit) => Promise<Response>;
const platformFetch: TokenFetch = (url, init) => fetch(url, init);

export interface PkceSession {
  codeVerifier: string;
  estado: string;
  nonce: string;
  url: string;
}

export function generateSiwcNonce(): string {
  return randomBytes(24).toString("base64url");
}


export function generateCodeVerifier(): string {
  return randomBytes(48).toString("base64url");
}

export function codeChallengeS256(codeVerifier: string): string {
  return createHash("sha256").update(codeVerifier, "ascii").digest("base64url");
}

export function createPkceSession(
  state: string,
  options: { nonce: string; clientId?: string; extAgentHostId: string },
): PkceSession {
  const codeVerifier = generateCodeVerifier();
  return {
    codeVerifier,
    estado: state,
    nonce: options.nonce,
    url: buildAuthorizationUrl({
      codeChallenge: codeChallengeS256(codeVerifier),
      estado: state,
      nonce: options.nonce,
      ...(options.clientId ? { clientId: options.clientId } : {}),
      extAgentHostId: options.extAgentHostId,
    }),
  };
}

export function buildAuthorizationUrl(input: {
  codeChallenge: string;
  estado: string;
  nonce: string;
  clientId?: string;
  extAgentHostId: string;
  redirectUri?: string;
}): string {
  const clientId = input.clientId ?? SIWC_DYNAMIC_CLIENT;
  const parameters = new URLSearchParams({
    response_type: "code",
    client_id: clientId,
    redirect_uri: input.redirectUri ?? SIWC_REDIRECT_URI,
    scope: SIWC_SCOPE,
    resource: SIWC_RESOURCE,
    nonce: input.nonce,
    ext_agent_host_id: input.extAgentHostId,
    code_challenge: input.codeChallenge,
    code_challenge_method: "S256",
    state: input.estado,
  });
  if (!input.clientId) parameters.set("agent_name_hint", SIWC_CLIENT_NAME);
  return `${AUTHORIZATION_ENDPOINT}?${parameters.toString()}`;
}


export function newSiwcHostId(): string {
  return `urn:uuid:${randomUUID()}`;
}

export function readPastedCallback(
  text: string,
): { code: string; state: string; clientId?: string; error?: string } | null {
  const cleaned = text.trim();
  const start = cleaned.indexOf("?");
  const query = start >= 0 ? cleaned.slice(start + 1) : cleaned.includes("=") ? cleaned : "";
  if (query === "") return null;
  const parameters = new URLSearchParams(query.split("#")[0]);
  const state = parameters.get("state")?.trim() ?? "";
  if (state === "") return null;
  const code = parameters.get("code")?.trim() ?? "";
  const clientId = parameters.get("client_id")?.trim();
  const error = parameters.get("error")?.trim();
  if (!code && !error) return null;
  return {
    code,
    state,
    ...(clientId ? { clientId } : {}),
    ...(error ? { error } : {}),
  };
}

export type TokenFailureReason = "refresh_token_revoked" | "recusado" | "rede";

export class TokenError extends Error {
  constructor(
    readonly motivo: TokenFailureReason,
    readonly status: number | null,
    detail?: string,
  ) {
    super(detail ?? `token exchange failed (${status ?? "without a reply"})`);
    this.name = "ErroDeToken";
  }
}

export function classifyTokenFailure(status: number | null, body: unknown): TokenFailureReason {
  if (status === null) return "rede";
  const error = (body as { error?: unknown; error_description?: unknown } | null) ?? {};
  const text = `${String(error.error ?? "")} ${String(error.error_description ?? "")}`.toLowerCase();
  if (text.includes("revoked") || text.includes("revog")) return "refresh_token_revoked";
  return "recusado";
}

async function replace(input: {
  corpo: Record<string, string>;
  fetchImpl: TokenFetch;
}): Promise<CodexTokens> {
  let response: Response;
  try {
    response = await input.fetchImpl(TOKEN_ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(input.corpo).toString(),
      signal: AbortSignal.timeout(15_000),
    });
  } catch (error) {
    throw new TokenError("rede", null, error instanceof Error ? error.message : String(error));
  }

  let body: unknown = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }
  const data = body as {
    access_token?: unknown;
    refresh_token?: unknown;
    id_token?: unknown;
    token_type?: unknown;
    scope?: unknown;
    expires_in?: unknown;
  } | null;
  if (
    !response.ok ||
    typeof data?.access_token !== "string" ||
    typeof data.refresh_token !== "string"
  ) {
    throw new TokenError(
      classifyTokenFailure(response.ok ? 400 : response.status, body),
      response.status,
    );
  }
  const seconds = typeof data.expires_in === "number" ? data.expires_in : null;
  return {
    access_token: data.access_token,
    refresh_token: data.refresh_token,
    ...(typeof data.id_token === "string" ? { id_token: data.id_token } : {}),
    ...(typeof data.token_type === "string" ? { token_type: data.token_type } : {}),
    ...(typeof data.scope === "string" ? { scopes: data.scope.split(/\s+/).filter(Boolean) } : {}),
    expires_at: seconds === null ? null : Date.now() + seconds * 1000,
  };
}

export function exchangeCodeForTokens(input: {
  code: string;
  codeVerifier: string;
  clientId: string;
  redirectUri?: string;
  fetchImpl?: TokenFetch;
}): Promise<CodexTokens> {
  return replace({
    fetchImpl: input.fetchImpl ?? platformFetch,
    corpo: {
      grant_type: "authorization_code",
      code: input.code,
      redirect_uri: input.redirectUri ?? SIWC_REDIRECT_URI,
      client_id: input.clientId,
      code_verifier: input.codeVerifier,
      resource: SIWC_RESOURCE,
    },
  });
}

export function renewWithRefreshToken(input: {
  refreshToken: string;
  clientId: string;
  fetchImpl?: TokenFetch;
}): Promise<CodexTokens> {
  return replace({
    fetchImpl: input.fetchImpl ?? platformFetch,
    corpo: {
      grant_type: "refresh_token",
      refresh_token: input.refreshToken,
      client_id: input.clientId,
      resource: SIWC_RESOURCE,
    },
  });
}
