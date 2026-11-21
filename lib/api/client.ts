import type { ZodSchema } from "zod";

import { ApiError, type ApiErrorBody } from "@/lib/api/types";
import { statusValeRepetir, statusValeRepetirEscrita } from "@/lib/api/retentativa";
import { mostrarAvisoOrgDivergente } from "@/lib/auth/aviso-org-divergente";
import { CODIGO_ORG_DIVERGENTE, HEADER_ORG_DA_ABA, orgDaAba } from "@/lib/auth/org-da-aba";
import { CODIGO_SENHA_PROVISORIA } from "@/lib/auth/senha-provisoria";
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

/** O prazo de uma ESCRITA — o orçamento que o fim do retry tirou sem repor. */
const MUTATION_TIMEOUT_MS = 30_000;

const MAX_ATTEMPTS = 3;
/**
 * Os status que valem outra tentativa moram em `lib/api/retentativa.ts` — a
 * MESMA régua que a camada de queries consulta.
 */
const MUTATING_METHODS = new Set<HttpMethod>(["POST", "PATCH", "PUT", "DELETE"]);

/** A ORGANIZAÇÃO SUMIU DEBAIXO DE QUEM ESTAVA COM A TELA ABERTA. */
// Sem o nome do produto dentro: uma imagem serve todas as marcas, e
// `tests/unit/branding.test.ts` varre `lib/` atrás de marca
const MARCA_DE_RECARGA = "org-ausente:recarga";

function leuMarca(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.sessionStorage.getItem(MARCA_DE_RECARGA) !== null;
  } catch {
    // Navegação privada ou armazenamento bloqueado. Sem a marca não há trava
    // contra o laço, então o mais seguro é NÃO recarregar:
    return true;
  }
}

/** Lido uma vez, no nascimento do módulo — que é uma vez por carregamento. */
let jaTentouRecarregar = leuMarca();

function limparMarcaDeRecarga(): void {
  if (!jaTentouRecarregar || typeof window === "undefined") return;
  jaTentouRecarregar = false;
  try {
    window.sessionStorage.removeItem(MARCA_DE_RECARGA);
  } catch {
    /* sem armazenamento, a marca já não existia */
  }
}

function pedirDecisaoAoServidor(): void {
  if (typeof window === "undefined" || jaTentouRecarregar) return;
  jaTentouRecarregar = true;
  try {
    window.sessionStorage.setItem(MARCA_DE_RECARGA, "1");
  } catch {
    return; // sem trava, não arrisca o laço
  }
  window.location.reload();
}

/**
 * A EMPRESA FOI SUSPENSA COM A TELA ABERTA. Diferente de `no_active_org`, aqui
 * o destino é um só — o hub `/account-suspended` (pagar, LGPD, trocar de …
 */
const HUB_DA_SUSPENSAO = "/account-suspended";

function irParaOHubDaSuspensao(): void {
  if (typeof window === "undefined" || window.location.pathname === HUB_DA_SUSPENSAO) return;
  window.location.assign(HUB_DA_SUSPENSAO);
}

/**
 * PRIMEIRO ACESSO COM SENHA PROVISÓRIA (#3876). O servidor recusa `/api/v1`
 * inteiro até a troca;
 */
const TELA_DE_TROCA_DE_SENHA = "/trocar-senha";

function irParaATelaDeTrocaDeSenha(): void {
  if (typeof window === "undefined") return;
  if (window.location.pathname === TELA_DE_TROCA_DE_SENHA) return;
  window.location.assign(TELA_DE_TROCA_DE_SENHA);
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
    // A organização DESTA aba, declarada em toda ESCRITA (#2335, metade 2).
    // Só em método mutante:
    const aba = orgDaAba();
    if (aba?.orgId) headers[HEADER_ORG_DA_ABA] = aba.orgId;
  }

  const serializedBody =
    body === undefined || body === null ? undefined : JSON.stringify(body);
  const timeoutMs =
    opts.timeoutMs ?? (MUTATING_METHODS.has(method) ? MUTATION_TIMEOUT_MS : DEFAULT_TIMEOUT_MS);

  let lastError: unknown;

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    const timeoutController = new AbortController();
    // Motivo explícito, não `abort()` puro: sem ele o navegador sintetiza um
    // `DOMException` cuja MENSAGEM é "signal is aborted without reason" — que …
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
        // A instalação voltou a responder: uma revogação futura nesta mesma aba
        // precisa poder recarregar de novo.
        limparMarcaDeRecarga();
        const parsed = (await readBodySafe(res)) as T;
        if (opts.schema) {
          return opts.schema.parse(parsed) as T;
        }
        return parsed;
      }

      // Repetição por STATUS: 429/502/503/504 em leitura; 429/503 em escrita.
      const valeRepetir = MUTATING_METHODS.has(method)
        ? statusValeRepetirEscrita(res.status)
        : statusValeRepetir(res.status);
      if (valeRepetir && attempt < MAX_ATTEMPTS) {
        const retryAfter = parseRetryAfterSeconds(res.headers.get("Retry-After"));
        const delay = retryAfter !== null ? retryAfter * 1000 : backoffMs(attempt);
        await sleep(delay, opts.signal);
        continue;
      }

      // Non-retry error: parse and throw
      const errBody = await readBodySafe(res);
      if (isApiErrorBody(errBody)) {
        const e = errBody.error;
        // Ver o bloco `MARCA_DE_RECARGA` acima. O `throw` continua acontecendo:
        if (res.status === 403 && e.code === "no_active_org") {
          pedirDecisaoAoServidor();
        }
        if (res.status === 403 && e.code === "org_suspended") {
          irParaOHubDaSuspensao();
        }
        if (res.status === 403 && e.code === CODIGO_SENHA_PROVISORIA) {
          irParaATelaDeTrocaDeSenha();
        }
        // #2335, metade 2: o servidor recusou a escrita porque a organização
        // que ESTA aba declarou diverge do cookie `active_org`.
        if (e.code === CODIGO_ORG_DIVERGENTE) {
          const detalhes = (e.details ?? {}) as {
            organization_id?: string;
            organization_name?: string;
          };
          const aba = orgDaAba();
          mostrarAvisoOrgDivergente({
            daAba: aba?.nome ?? null,
            daSessao: detalhes.organization_name ?? detalhes.organization_id ?? null,
            idioma: aba?.idioma ?? null,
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
      // ⚠️ TIMEOUT NUMA ESCRITA NÃO É "não aconteceu" — é "não sei".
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
  /**
   * `body` é OPCIONAL e novo: a rota de cancelar agendamento exige `{id, reason}`
   * no corpo do DELETE — o motivo do cancelamento é obrigatório de propósito …
   */
  delete<T>(path: string, body?: unknown, opts?: RequestOpts): Promise<T> {
    return request<T>("DELETE", path, body, opts);
  },
};
