/** Wrappers canônicos de API (sucesso e erro). */

import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";

import { requestIdJaLogado } from "@/lib/log/request-id-logado";
import { logger } from "@/lib/logger";
import type { ApiErrorCode } from "@/lib/api/errors";

// Tipos públicos

export type CursorMeta = {
  cursor?: string | null;
  has_more?: boolean;
  total?: number | null;
};

export type ApiSuccess<T> = {
  data: T;
  meta?: CursorMeta & Record<string, unknown>;
};

export type ApiError = {
  error: {
    code: string;
    message: string;
    details?: unknown;
  };
};

export type ApiResponse<T> = ApiSuccess<T> | ApiError;

// Helpers

type OkOptions = {
  status?: 200 | 201 | 204;
  meta?: ApiSuccess<unknown>["meta"];
  requestId?: string;
  headers?: HeadersInit;
};

export function ok<T>(data: T, opts: OkOptions = {}): NextResponse<ApiSuccess<T>> {
  const { status = 200, meta, requestId, headers } = opts;
  const body: ApiSuccess<T> = meta ? { data, meta } : { data };

  const res = NextResponse.json(body, { status, headers });
  res.headers.set("X-Request-Id", requestId ?? randomUUID());
  return res;
}

type FailOptions = {
  details?: unknown;
  requestId?: string;
  headers?: HeadersInit;
};

export function fail(
  code: ApiErrorCode | (string & {}),
  message: string,
  status: number,
  opts: FailOptions = {},
): NextResponse<ApiError> {
  const body: ApiError = {
    error: {
      code,
      message,
      ...(opts.details !== undefined ? { details: opts.details } : {}),
    },
  };

  // O ID é resolvido UMA vez (#3971): é o mesmo que vai no header e no log.
  const requestId = opts.requestId ?? randomUUID();

  const res = NextResponse.json(body, { status, headers: opts.headers });
  res.headers.set("X-Request-Id", requestId);

  // 5xx é defeito nosso, e é o caso em que alguém vai PROCURAR este ID no log:
  // a resposta não diz o que houve, por desenho.
  if (status >= 500 && !requestIdJaLogado(requestId)) {
    logger.error("api: resposta de erro sem log da rota", { requestId, code, status });
  }

  return res;
}

// Resposta montada à mão (#4107)

/**
 * Carimba o `X-Request-Id` numa resposta que NÃO passa por `ok()`/`fail()` —
 * arquivo, imagem, redirect, stream, `new NextResponse(null, { status: 401 })`.
 */
export function comIdDaRequisicao<T extends Response>(res: T, reqOuId: Request | string | null | undefined): T {
  // `reqOuId` pode ser um dublê de requisição sem `headers` (os testes de rota
  // montam `{ headers: undefined }`):
  const cabecalhos =
    typeof reqOuId === "object" && reqOuId !== null ? reqOuId.headers : undefined;
  const doHeader =
    typeof reqOuId === "string" ? reqOuId : cabecalhos?.get?.("x-request-id");
  const requestId = doHeader && doHeader.length > 0 ? doHeader : randomUUID();

  // Quem já carimbou o PRÓPRIO id (o export de tenant, o `/api/mcp`) manda:
  if (res.headers.has("X-Request-Id")) return res;

  try {
    res.headers.set("X-Request-Id", requestId);
    return res;
  } catch {
    // Cabeçalhos IMUTÁVEIS (todo `Response.redirect` reconstruído por
    // `NextResponse.redirect`):
    const cabecalhos = new Headers(res.headers);
    cabecalhos.set("X-Request-Id", requestId);
    return new NextResponse(res.body, {
      status: res.status,
      statusText: res.statusText,
      headers: cabecalhos,
    }) as unknown as T;
  }
}

// Atalhos comuns

export const noContent = (requestId?: string) => {
  const res = new NextResponse(null, { status: 204 });
  res.headers.set("X-Request-Id", requestId ?? randomUUID());
  return res;
};
