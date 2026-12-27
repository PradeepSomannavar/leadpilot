import type { ZodSchema } from "zod";

import { ApiError, type ApiErrorBody } from "@/lib/api/types";
import { isRetryableStatus, isWriteRetryableStatus } from "@/lib/api/retry";
import { showOrganizationMismatchNotice } from "@/lib/auth/notice-org-mismatched";
import { CODIGO_ORG_DIVERGENTE, HEADER_ORG_DA_ABA, tabOrganization } from "@/lib/auth/tab-organization";
import { CODIGO_SENHA_PROVISORIA } from "@/lib/auth/temporary-password";
import { randomId } from "@/lib/random-id";

type HttpMethod = "GET" | "POST" | "PATCH" | "PUT" | "DELETE";

export type RequestOpts = {
  schema?: ZodSchema<unknown>;
  idempotencyKey?: string;
  timeoutMs?: number;
  headers?: Record<string, string>;
  signal?: AbortSignal;
};

const DEFAULT_TIMEOUT_MS = 10_000;


const MUTATION_TIMEOUT_MS = 30_000;

const MAX_ATTEMPTS = 3;

const MUTATING_METHODS = new Set<HttpMethod>(["POST", "PATCH", "PUT", "DELETE"]);




const RELOAD_MARKER = "org-ausente:recarga";

function readMarker(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.sessionStorage.getItem(RELOAD_MARKER) !== null;
  } catch {


    return true;
  }
}


let alreadyTriedReload = readMarker();

function clearReloadMarker(): void {
  if (!alreadyTriedReload || typeof window === "undefined") return;
  alreadyTriedReload = false;
  try {
    window.sessionStorage.removeItem(RELOAD_MARKER);
  } catch {
    /* sem armazenamento, a marca já não existia */
  }
}

function requestServerDecision(): void {
  if (typeof window === "undefined" || alreadyTriedReload) return;
  alreadyTriedReload = true;
  try {
    window.sessionStorage.setItem(RELOAD_MARKER, "1");
  } catch {
    return; // sem trava, não arrisca o laço
  }
  window.location.reload();
}


const SUSPENSION_HUB = "/account-suspended";

function goToSuspensionHub(): void {
  if (typeof window === "undefined" || window.location.pathname === SUSPENSION_HUB) return;
  window.location.assign(SUSPENSION_HUB);
}


const PASSWORD_CHANGE_SCREEN = "/change-password";

function goToPasswordChangeScreen(): void {
  if (typeof window === "undefined") return;
  if (window.location.pathname === PASSWORD_CHANGE_SCREEN) return;
  window.location.assign(PASSWORD_CHANGE_SCREEN);
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason ?? new Error("aborted"));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason ?? new Error("aborted"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function backoffMs(attempt: number): number {
  const base = 200 * Math.pow(2, attempt - 1);
  const jitter = Math.random() * 100 - 50;
  return Math.max(0, Math.round(base + jitter));
}

function parseRetryAfterSeconds(value: string | null): number | null {
  if (!value) return null;
  const n = parseInt(value, 10);
  if (Number.isNaN(n) || n <= 0) return null;
  return n;
}

function synthesizeCode(status: number): string {
  if (status >= 500) return "internal_error";
  if (status === 429) return "rate_limited";
  if (status === 401) return "unauthorized";
  if (status === 403) return "forbidden";
  if (status === 404) return "not_found";
  if (status >= 400) return "unknown_error";
  return "unknown_error";
}

function combineSignals(signals: Array<AbortSignal | undefined>): AbortSignal {
  const controller = new AbortController();
  for (const sig of signals) {
    if (!sig) continue;
    if (sig.aborted) {
      controller.abort(sig.reason);
      break;
    }
    sig.addEventListener(
      "abort",
      () => controller.abort(sig.reason),
      { once: true },
    );
  }
  return controller.signal;
}

async function readBodySafe(res: Response): Promise<unknown> {
  const text = await res.text();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function isApiErrorBody(value: unknown): value is ApiErrorBody {
  return (
    typeof value === "object" &&
    value !== null &&
    "error" in value &&
    typeof (value as { error: unknown }).error === "object" &&
    (value as { error: unknown }).error !== null
  );
}

async function request<T>(
  method: HttpMethod,
  path: string,
  body: unknown,
  opts: RequestOpts = {},
): Promise<T> {
  const requestId = randomId();
  const headers: Record<string, string> = {
    Accept: "application/json",
    "X-Request-Id": requestId,
    ...(opts.headers ?? {}),
  };

  if (body !== undefined && body !== null) {
    headers["Content-Type"] ??= "application/json";
  }

  if (MUTATING_METHODS.has(method)) {
    headers["Idempotency-Key"] ??= opts.idempotencyKey ?? randomId();


    const tab = tabOrganization();
    if (tab?.orgId) headers[HEADER_ORG_DA_ABA] = tab.orgId;
  }

  const serializedBody =
    body === undefined || body === null ? undefined : JSON.stringify(body);
  const timeoutMs =
    opts.timeoutMs ?? (MUTATING_METHODS.has(method) ? MUTATION_TIMEOUT_MS : DEFAULT_TIMEOUT_MS);

  let lastError: unknown;

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    const timeoutController = new AbortController();


    const timer = setTimeout(() => {
      timeoutController.abort(
        new DOMException(`The request didn't respond within ${timeoutMs}ms.`, "TimeoutError"),
      );
    }, timeoutMs);
    const signal = combineSignals([timeoutController.signal, opts.signal]);

    try {
      const res = await fetch(path, {
        method,
        headers,
        body: serializedBody,
        credentials: "same-origin",
        signal,
      });

      const responseRequestId = res.headers.get("X-Request-Id") ?? requestId;

      if (res.ok) {


        clearReloadMarker();
        const parsed = (await readBodySafe(res)) as T;
        if (opts.schema) {
          return opts.schema.parse(parsed) as T;
        }
        return parsed;
      }


      const shouldRetry = MUTATING_METHODS.has(method)
        ? isWriteRetryableStatus(res.status)
        : isRetryableStatus(res.status);
      if (shouldRetry && attempt < MAX_ATTEMPTS) {
        const retryAfter = parseRetryAfterSeconds(res.headers.get("Retry-After"));
        const delay = retryAfter !== null ? retryAfter * 1000 : backoffMs(attempt);
        await sleep(delay, opts.signal);
        continue;
      }

      // Non-retry error: parse and throw
      const errBody = await readBodySafe(res);
      if (isApiErrorBody(errBody)) {
        const e = errBody.error;

        if (res.status === 403 && e.code === "no_active_org") {
          requestServerDecision();
        }
        if (res.status === 403 && e.code === "org_suspended") {
          goToSuspensionHub();
        }
        if (res.status === 403 && e.code === CODIGO_SENHA_PROVISORIA) {
          goToPasswordChangeScreen();
        }


        if (e.code === CODIGO_ORG_DIVERGENTE) {
          const details = (e.details ?? {}) as {
            organization_id?: string;
            organization_name?: string;
          };
          const tab = tabOrganization();
          showOrganizationMismatchNotice({
            daAba: tab?.nome ?? null,
            daSessao: details.organization_name ?? details.organization_id ?? null,
            idioma: tab?.idioma ?? null,
          });
        }
        throw new ApiError(
          res.status,
          e.code ?? synthesizeCode(res.status),
          e.details,
          e.request_id ?? responseRequestId,
          e.message,
        );
      }
      throw new ApiError(
        res.status,
        synthesizeCode(res.status),
        undefined,
        responseRequestId,
        typeof errBody === "string" && errBody.length > 0
          ? errBody
          : `HTTP ${res.status}`,
        true,
      );
    } catch (err) {
      // ApiError thrown above for non-retryable: propagate immediately
      if (err instanceof ApiError) {
        throw err;
      }
      // Caller-provided signal aborted: propagate without retry
      if (opts.signal?.aborted) {
        throw err;
      }

      if (MUTATING_METHODS.has(method)) {
        throw err;
      }
      lastError = err;
      if (attempt < MAX_ATTEMPTS) {
        await sleep(backoffMs(attempt), opts.signal);
        continue;
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  // Exhausted retries on retryable status: throw a synthetic ApiError
  throw lastError ??
    new ApiError(
      503,
      "service_unavailable",
      undefined,
      requestId,
      "Max retries exhausted",
    );
}

export const apiClient = {
  get<T>(path: string, opts?: RequestOpts): Promise<T> {
    return request<T>("GET", path, undefined, opts);
  },
  post<T>(path: string, body: unknown, opts?: RequestOpts): Promise<T> {
    return request<T>("POST", path, body, opts);
  },
  patch<T>(path: string, body: unknown, opts?: RequestOpts): Promise<T> {
    return request<T>("PATCH", path, body, opts);
  },
  put<T>(path: string, body: unknown, opts?: RequestOpts): Promise<T> {
    return request<T>("PUT", path, body, opts);
  },

  delete<T>(path: string, body?: unknown, opts?: RequestOpts): Promise<T> {
    return request<T>("DELETE", path, body, opts);
  },
};
