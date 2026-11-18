import { irAoDesafioDeMfa } from "@/lib/auth/ir-ao-desafio-de-mfa";

export type ExtensionApiError = { code: string; message: string };

export type ExtensionApiResult<T> =
  | { ok: true; data: T }
  | {
      ok: false;
      status: number;
      error: ExtensionApiError;
      /** Sem resposta HTTP: a mutação pode ter chegado e precisa de recibo. */
      uncertain: boolean;
    };

export async function requestExtensionApi<T>(
  input: RequestInfo | URL,
  init?: RequestInit,
): Promise<ExtensionApiResult<T>> {
  const method = (init?.method ?? "GET").toUpperCase();
  const isMutation = method !== "GET" && method !== "HEAD";
  let response: Response;
  try {
    response = await fetch(input, { ...init, cache: "no-store" });
  } catch {
    return {
      ok: false,
      status: 0,
      uncertain: true,
      error: {
        code: "connection_failed",
        message: "The connection dropped before the server confirmed the result.",
      },
    };
  }

  let body: { data?: T; error?: Partial<ExtensionApiError> } | null = null;
  try {
    body = (await response.json()) as { data?: T; error?: Partial<ExtensionApiError> };
  } catch {
    return {
      ok: false,
      status: response.status,
      uncertain: isMutation,
      error: {
        code: "unexpected_response",
        message: "The server responded in an unexpected format. Reload and try again.",
      },
    };
  }

  if (!response.ok || body?.data === undefined) {
    if (response.status === 403 && body?.error?.code === "mfa_required") irAoDesafioDeMfa();
    return {
      ok: false,
      status: response.status,
      uncertain: isMutation && (response.status >= 500 || response.ok),
      error: {
        code: body?.error?.code ?? "request_failed",
        message: body?.error?.message ?? "The operation couldn't be completed.",
      },
    };
  }

  return { ok: true, data: body.data };
}
