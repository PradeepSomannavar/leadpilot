
import { createHash } from "node:crypto";
import { headers } from "next/headers";

import { checkRateLimit, peekRateLimit } from "@/lib/ai/dispatcher/rate-limit";
import { clientIpFromHeaders } from "@/lib/http/ip-do-cliente";

export interface AuthRateLimits {

  ip: number;

  id?: number;
  windowSec: number;
}


function opaque(value: string): string {
  return createHash("sha256").update(value.trim().toLowerCase()).digest("hex").slice(0, 32);
}


export async function authRateLimited(
  action: string,
  identifier: string | null,
  limits: AuthRateLimits,
): Promise<boolean> {
  const ip = clientIpFromHeaders(await headers());

  // SEM IP identificável, o limite por IP não entra — e isto é decisão de
  // segurança, não relaxamento.
  if (ip !== null) {
    const byIp = await checkRateLimit(`auth:${action}:ip:${opaque(ip)}`, limits.ip, limits.windowSec);
    if (!byIp.allowed) return true;
  }

  if (identifier && limits.id !== undefined) {
    const byId = await checkRateLimit(
      `auth:${action}:id:${opaque(identifier)}`,
      limits.id,
      limits.windowSec,
    );
    if (!byId.allowed) return true;
  }

  return false;
}



const LOGIN_IP_DEFAULT = 60;


function loginIpLimit(): number {
  const raw = process.env.AUTH_RATE_LIMIT_LOGIN_IP;
  if (raw === undefined) return LOGIN_IP_DEFAULT;
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) && n > 0 ? n : LOGIN_IP_DEFAULT;
}

export const AUTH_LIMITS = {
  login: { ip: loginIpLimit(), id: 5, windowSec: 300 },
  signup: { ip: 20, windowSec: 3600 },
  reset: { ip: 30, id: 3, windowSec: 3600 },
  invite_accept: { ip: 60, windowSec: 3600 },


  org_recovery: { ip: 5, id: 3, windowSec: 3600 },
  mfa: { ip: 30, id: 3, windowSec: 60 },
} satisfies Record<string, AuthRateLimits>;

export const __LOGIN_IP_DEFAULT_FOR_TEST = LOGIN_IP_DEFAULT;


export async function isAccountLockedByFailures(email: string, limits: AuthRateLimits): Promise<boolean> {
  if (limits.id === undefined) return false;
  const current = await peekRateLimit(`auth:login_fail:id:${opaque(email)}`, limits.windowSec);
  return current >= limits.id;
}


export async function recordLoginFailure(email: string, limits: AuthRateLimits): Promise<void> {
  if (limits.id === undefined) return;
  await checkRateLimit(`auth:login_fail:id:${opaque(email)}`, limits.id, limits.windowSec);
}

/**
 * Bloqueio por falha de TOKEN DE API (`dsk_...`) — o MCP não tinha nenhum
 * (issue #1447).
 */
export interface TokenFailureLimits {

  ip: number;

  token: number;
  windowSec: number;
}

export const TOKEN_FAILURE_LIMITS: TokenFailureLimits = { ip: 30, token: 5, windowSec: 300 };

export interface TokenFailureOptions {

  contaNoIp?: boolean;
}

function tokenFailureIpKey(ip: string): string {
  return `api_token_fail:ip:${opaque(ip)}`;
}

function tokenFailureValueKey(plaintext: string): string {
  return `api_token_fail:token:${opaque(plaintext)}`;
}


export async function tokenFailureLimited(
  plaintext: string | null,
  limits: TokenFailureLimits = TOKEN_FAILURE_LIMITS,
): Promise<boolean> {
  try {
    const ip = clientIpFromHeaders(await headers());
    if (ip !== null && (await peekRateLimit(tokenFailureIpKey(ip), limits.windowSec)) >= limits.ip) {
      return true;
    }
    if (
      plaintext !== null &&
      (await peekRateLimit(tokenFailureValueKey(plaintext), limits.windowSec)) >= limits.token
    ) {
      return true;
    }
    return false;
  } catch (err) {
    console.error(
      "[auth.rate-limit] teto de token indisponível (falha aberta)",
      err instanceof Error ? err.message : err,
    );
    return false;
  }
}


export async function recordTokenFailure(
  plaintext: string | null,
  options: TokenFailureOptions = {},
  limits: TokenFailureLimits = TOKEN_FAILURE_LIMITS,
): Promise<void> {
  const accountOnIp = options.contaNoIp ?? true;
  try {
    if (accountOnIp) {
      const ip = clientIpFromHeaders(await headers());
      if (ip !== null) {
        await checkRateLimit(tokenFailureIpKey(ip), limits.ip, limits.windowSec);
      }
    }
    if (plaintext !== null) {
      await checkRateLimit(tokenFailureValueKey(plaintext), limits.token, limits.windowSec);
    }
  } catch (err) {
    console.error(
      "[auth.rate-limit] falha ao registrar tentativa de token (falha aberta)",
      err instanceof Error ? err.message : err,
    );
  }
}


const DAILY_MFA = { id: 15, windowSec: 86400 } as const;

/**
 * Bloqueio por FALHA no segundo fator (MFA/TOTP), contado no servidor e não
 * no navegador — a mesma dupla proteção do `login` …
 */
export async function isMfaLockedByFailures(
  userId: string,
  limits: AuthRateLimits = AUTH_LIMITS.mfa,
  daily: { id: number; windowSec: number } = DAILY_MFA,
): Promise<boolean> {
  const ip = clientIpFromHeaders(await headers());
  if (ip !== null) {
    const currentIp = await peekRateLimit(`auth:mfa_fail:ip:${opaque(ip)}`, limits.windowSec);
    if (currentIp >= limits.ip) return true;
  }
  if (limits.id !== undefined) {
    const currentId = await peekRateLimit(`auth:mfa_fail:id:${opaque(userId)}`, limits.windowSec);
    if (currentId >= limits.id) return true;
  }
  const currentDay = await peekRateLimit(`auth:mfa_fail_daily:id:${opaque(userId)}`, daily.windowSec);
  return currentDay >= daily.id;
}

/** Registra uma tentativa de MFA/TOTP que falhou no contador do servidor. */
export async function recordMfaFailure(
  userId: string,
  limits: AuthRateLimits = AUTH_LIMITS.mfa,
  daily: { id: number; windowSec: number } = DAILY_MFA,
): Promise<void> {
  const ip = clientIpFromHeaders(await headers());
  if (ip !== null) {
    await checkRateLimit(`auth:mfa_fail:ip:${opaque(ip)}`, limits.ip, limits.windowSec);
  }
  if (limits.id !== undefined) {
    await checkRateLimit(`auth:mfa_fail:id:${opaque(userId)}`, limits.id, limits.windowSec);
  }
  await checkRateLimit(`auth:mfa_fail_daily:id:${opaque(userId)}`, daily.id, daily.windowSec);
}
