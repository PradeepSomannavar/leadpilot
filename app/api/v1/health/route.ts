/** GET /api/v1/health — are Supabase, Redis, and WAHA responding? */
import { timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";

import { env } from "@/lib/env";
import { targetOf, classifyReachabilityFailure, type ReachabilityFailure } from "@/lib/net/alcance";
import { validarConfigRedisRest } from "@/lib/redis-config";
import { urlDoSupabaseNoServidor } from "@/lib/supabase/url-do-servidor";
import { withRequestId } from "@/lib/api/wrappers";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type CheckStatus = "ok" | "degraded" | "down";

/** Why the check failed. `credencial_recusada` means 401/403: the service replied but denied access. */
type FailureReason =
  | ReachabilityFailure
  | "credencial_recusada"
  | "resposta_inesperada"
  | "projeto_indisponivel"
  | "nao_configurado"
  | "configuracao_invalida";

type Check = {
  status: CheckStatus;
  latency_ms: number;
  error?: string;
  reason?: FailureReason;
  /** Protocol, host, and port we tried. Only with authenticated `?verbose=1`. */
  target?: string;
};

const TIMEOUT_MS = 3_000;

async function withTimeout<T>(p: Promise<T>, ms = TIMEOUT_MS): Promise<T> {
  return Promise.race([
    p,
    new Promise<T>((_, reject) =>
      setTimeout(() => reject(new Error(`timeout after ${ms}ms`)), ms),
    ),
  ]);
}

/** The service was reachable and replied, but the response is not usable. */
function reasonForHttpStatus(status: number): FailureReason {
  return status === 401 || status === 403 ? "credencial_recusada" : "resposta_inesperada";
}

/** Did the `200` response come from PostgREST? */
function isPostgrestBody(body: string): boolean {
  if (!body) return true;
  try {
    JSON.parse(body);
    return true;
  } catch {
    return false;
  }
}

async function checkSupabase(): Promise<Check> {
  const t0 = Date.now();
  // The probe uses the SAME address the app uses to reach the database,
  // not the public address:
  const url = urlDoSupabaseNoServidor(env.SUPABASE_SERVER_URL, env.NEXT_PUBLIC_SUPABASE_URL);
  try {
    // Lightweight REST ping with the anon key — no service_role needed for a health check.
    // A 200 (JSON) or 401/403 means the connection and API key are OK.
    const key = env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    const res = await withTimeout(
      fetch(`${url}/rest/v1/organizations?select=id&limit=1`, {
        headers: {
          apikey: key,
          Authorization: `Bearer ${key}`,
          // SEND THE SCHEMA EXPLICITLY, just as the rest of the app does.
          "Accept-Profile": "public",
        },
        cache: "no-store",
        // DO NOT FOLLOW REDIRECTS: this distinguishes "the database responded"
        // from "something else responded."
        redirect: "manual",
      }),
    );
    // 3xx: PostgREST did not answer at the database address — a proxy sent us
    // elsewhere (to the login page in the observed case). …
    if (res.status >= 300 && res.status < 400) {
      const destination = res.headers.get("location");
      return {
        status: "down",
        latency_ms: Date.now() - t0,
        error: destination ? `redirect_${res.status}: ${destination}` : `redirect_${res.status}`,
        reason: "resposta_inesperada",
        target: targetOf(url),
      };
    }
    // 401/403 (auth OK but RLS denies anon) → PostgREST reached, connection OK
    if (res.status === 401 || res.status === 403) {
      return { status: "ok", latency_ms: Date.now() - t0, target: targetOf(url) };
    }
    // Read the body ONCE: it distinguishes Supabase project downtime from
    // generic slowness. Do not open a new connection or retry:
    const bodyRead = withTimeout(res.text());
    const body = (res.status === 200 ? await bodyRead : await bodyRead.catch(() => "")).trim();
    const isProjectUnavailable =
      res.status === 522 ||
      /PGRST002/i.test(body) ||
      (res.status >= 500 && /schema cache/i.test(body));
    if (isProjectUnavailable) {
      return {
        status: "down",
        latency_ms: Date.now() - t0,
        error: "projeto_indisponivel (PGRST002/522/schema cache): reinicie o projeto no Supabase (Restart project) — ver docs/runbooks/supabase-compute-insuficiente-free.md",
        reason: "projeto_indisponivel",
        target: targetOf(url),
      };
    }
    // 200 (empty list due to RLS) → connection OK, but only if the response
    // actually came from PostgREST.
    if (res.status === 200) {
      if (isPostgrestBody(body)) {
        return { status: "ok", latency_ms: Date.now() - t0, target: targetOf(url) };
      }
      return {
        status: "down",
        latency_ms: Date.now() - t0,
        error: `resposta_nao_json (content-type: ${res.headers.get("content-type") ?? "ausente"})`,
        reason: "resposta_inesperada",
        target: targetOf(url),
      };
    }
    return {
      status: "down",
      latency_ms: Date.now() - t0,
      error: `http_${res.status}`,
      reason: reasonForHttpStatus(res.status),
      target: targetOf(url),
    };
  } catch (e) {
    return {
      status: "down",
      latency_ms: Date.now() - t0,
      error: e instanceof Error ? e.message : String(e),
      reason: classifyReachabilityFailure(e),
      target: targetOf(url),
    };
  }
}

async function checkRedis(): Promise<Check> {
  const t0 = Date.now();
  const url = env.UPSTASH_REDIS_REST_URL;
  const token = env.UPSTASH_REDIS_REST_TOKEN;

  /**
   * Check the value's FORMAT before making a network request; the reason tells
   * the operator what to do next.
   */
  const config = validarConfigRedisRest(url, token);
  if (!config.ok) {
    if (config.reason === "nao_configurado") {
      return { status: "degraded", latency_ms: 0, error: "not_configured", reason: "nao_configurado" };
    }
    return {
      status: "down",
      latency_ms: 0,
      error: `configuracao_invalida: UPSTASH_REDIS_REST_URL=${url}`,
      reason: "configuracao_invalida",
      target: targetOf(url),
    };
  }
  try {
    // Upstash REST protocol (compatible with serverless-redis-http): command in
    // the body of a POST to the root. No GET /ping — self-hosted SRH would return 404.
    const res = await withTimeout(
      fetch(url, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify(["PING"]),
        cache: "no-store",
      }),
    );
    if (!res.ok) {
      return {
        status: "down",
        latency_ms: Date.now() - t0,
        error: `http_${res.status}`,
        reason: reasonForHttpStatus(res.status),
        target: targetOf(url),
      };
    }
    return { status: "ok", latency_ms: Date.now() - t0, target: targetOf(url) };
  } catch (e) {
    return {
      status: "down",
      latency_ms: Date.now() - t0,
      error: e instanceof Error ? e.message : String(e),
      reason: classifyReachabilityFailure(e),
      target: targetOf(url),
    };
  }
}

async function checkWaha(): Promise<Check> {
  const t0 = Date.now();
  const base = env.WAHA_API_BASE_URL;
  if (!base) {
    return { status: "degraded", latency_ms: 0, error: "not_configured", reason: "nao_configurado" };
  }
  try {
    // /api/sessions checks connectivity AND authentication together. WAHA Core does not
    // expose /api/health (it would return 404 even when authenticated).
    const res = await withTimeout(
      fetch(`${base.replace(/\/$/, "")}/api/sessions`, {
        headers: env.WAHA_API_KEY ? { "X-Api-Key": env.WAHA_API_KEY } : {},
        cache: "no-store",
      }),
    );
    if (!res.ok) {
      return {
        status: "down",
        latency_ms: Date.now() - t0,
        error: `http_${res.status}`,
        reason: reasonForHttpStatus(res.status),
        target: targetOf(base),
      };
    }
    return { status: "ok", latency_ms: Date.now() - t0, target: targetOf(base) };
  } catch (e) {
    return {
      status: "down",
      latency_ms: Date.now() - t0,
      error: e instanceof Error ? e.message : String(e),
      reason: classifyReachabilityFailure(e),
      target: targetOf(base),
    };
  }
}

/**
 * The internal cron secret also enables verbose mode. Same contract as
 * `/api/v1/system/agent`:
 */
function matchesInternalSecret(req: NextRequest): boolean {
  const auth = req.headers.get("authorization") ?? "";
  const bearer = auth.startsWith("Bearer ") ? auth.slice("Bearer ".length).trim() : "";
  const provided = bearer || (req.headers.get("x-cron-secret")?.trim() ?? "");
  if (!provided) return false;
  const accepted = [env.INTERNAL_CRON_SECRET, env.INTERNAL_SECRET].filter(Boolean);
  return accepted.some((expected) => {
    const a = Buffer.from(provided);
    const b = Buffer.from(expected);
    // timingSafeEqual THROWS when the lengths differ.
    return a.length === b.length && timingSafeEqual(a, b);
  });
}

/** Without the secret, do not expose the address through either `target` or `error`. */
function withoutTarget(check: Check): Check {
  const { target: _hidden, error, ...rest } = check;
  return error === undefined ? rest : { ...rest, error: "erro_ao_consultar" };
}

export async function GET(req: NextRequest) {
  const [supabase, redis, waha] = await Promise.all([
    checkSupabase(),
    checkRedis(),
    checkWaha(),
  ]);

  const verbose = req.nextUrl.searchParams.get("verbose") === "1" && matchesInternalSecret(req);
  const filterCheck = verbose ? (c: Check) => c : withoutTarget;
  const checks = { supabase: filterCheck(supabase), redis: filterCheck(redis), waha: filterCheck(waha) };

  const anyDown = Object.values(checks).some((c) => c.status === "down");
  const anyDegraded = Object.values(checks).some((c) => c.status === "degraded");
  const status: "healthy" | "degraded" | "unhealthy" = anyDown
    ? "unhealthy"
    : anyDegraded
      ? "degraded"
      : "healthy";

  const httpStatus = status === "unhealthy" ? 503 : 200;

  return withRequestId(NextResponse.json(
    {
      data: {
        status,
        // APP_VERSION is injected at image build time (ARG in the Dockerfile):
        // "1.2.3" for a release, or the short SHA for an untagged build.
        version: process.env.APP_VERSION || "desconhecido",
        timestamp: new Date().toISOString(),
        checks,
      },
    },
    { status: httpStatus },
  ), req);
}
