import { randomUUID } from "node:crypto";
import { z } from "zod";

import { fail } from "@/lib/api/wrappers";
import { loadAuthUser, mfaEmDividaEstrita, sessionAal } from "@/lib/auth/server";
import type { AuthUser } from "@/lib/auth/types";
import { traduzir } from "@/lib/i18n/dicionario";
import type { Idioma } from "@/lib/i18n/idiomas";
import { logger } from "@/lib/logger";
import { createClient } from "@/lib/supabase/server";

import { ExtensionError } from "./errors";

/** Falhas do gestor, separadas das falhas do arquivo/distribuição. */
export class ExtensionServiceError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status = 409,
  ) {
    super(message);
    this.name = "ExtensionServiceError";
  }
}

type PlatformCheck = { ok: true; user: AuthUser } | { ok: false; response: Response };

/** Guard de API: o guard de páginas redireciona e não deve virar resposta JSON 500. */
export async function requireExtensionPlatform(): Promise<PlatformCheck> {
  const user = await loadAuthUser();
  if (!user) {
    return { ok: false, response: fail("unauthenticated", "Log in to continue.", 401) };
  }
  return requireExtensionPlatformFor(user);
}

/**
 * O que a REGRA devolve: o usuário, ou o CÓDIGO que a resposta de API traduz.
 *
 * A regra é separada da `Response` de propósito (#2147, item 1): a mesma
 * conferência serve quem responde JSON e quem responde Server Action, e uma
 * `Response` não atravessa fronteira de Server Action. Quem chama a regra não
 * reimplementa `is_platform_admin`, escopo `full`, recusa de sessão de suporte
 * nem `aal2` — ele só traduz o código no próprio vocabulário.
 */
export type RegraPlatformAdmin =
  | { ok: true; user: AuthUser }
  | { ok: false; codigo: "forbidden" | "upstream_unavailable" | "mfa_required" };

/** A conferência em si: plataforma, sessão de suporte, escopo `full` e `aal2`. */
export async function regraPlatformAdmin(user: AuthUser): Promise<RegraPlatformAdmin> {
  if (!user.is_platform_admin || user.support) return { ok: false, codigo: "forbidden" };
  const db = await createClient();
  const { data: platform, error } = await db
    .from("platform_admins")
    .select("scope, mfa_required")
    .eq("user_id", user.id)
    .is("revoked_at", null)
    .maybeSingle();
  if (error) return { ok: false, codigo: "upstream_unavailable" };
  if (!platform || platform.scope !== "full") return { ok: false, codigo: "forbidden" };
  if ((platform.mfa_required && (await sessionAal()) !== "aal2") || (await mfaEmDividaEstrita())) {
    return { ok: false, codigo: "mfa_required" };
  }
  return { ok: true, user };
}

/**
 * A mesma conferência, para quem já carregou o usuário. Recarregar faria um segundo getUser() pela
 * rede, e uma falha passageira nele viraria 401, lido como "não administra a instalação".
 */
export async function requireExtensionPlatformFor(user: AuthUser): Promise<PlatformCheck> {
  const regra = await regraPlatformAdmin(user);
  if (regra.ok) return { ok: true, user: regra.user };
  const t = (text: string) => traduzir(text, user.idioma);
  if (regra.codigo === "upstream_unavailable") {
    return {
      ok: false,
      response: fail("upstream_unavailable", t("We couldn't confirm the access permission."), 503),
    };
  }
  if (regra.codigo === "mfa_required") {
    return {
      ok: false,
      response: fail(
        "mfa_required",
        t("Confirm the code from your authenticator app to continue."),
        403,
      ),
    };
  }
  return {
    ok: false,
    response: fail("forbidden", t("Only the installation administrator can manage the available packages."), 403),
  };
}

export function operationKey(request: Request): string {
  const key = z.string().uuid().safeParse(request.headers.get("Idempotency-Key"));
  if (!key.success) {
    throw new ExtensionServiceError(
      "validation_failed",
      "The request ID is missing. Reload the page and try again.",
      422,
    );
  }
  return key.data;
}

/**
 * Precondição da tela, nunca autoridade. A organização continua vindo do
 * resolvedor canônico; uma aba antiga não pode gravar usando um cookie que
 * outra aba mudou desde a última leitura.
 */
export function requireExtensionOrganization(request: Request, organizationId: string): void {
  const expected = z.string().uuid().safeParse(request.headers.get("X-Expected-Organization-Id"));
  if (!expected.success) {
    throw new ExtensionServiceError(
      "validation_failed",
      "The organization context is missing. Reload the page and try again.",
      400,
    );
  }
  if (expected.data.toLowerCase() !== organizationId.toLowerCase()) {
    throw new ExtensionServiceError(
      "extension_context_changed",
      "The active organization changed in another tab. Reload the page before continuing.",
    );
  }
}

export function extensionId(value: string): string {
  const result = z.string().uuid().safeParse(value);
  if (!result.success)
    throw new ExtensionServiceError("not_found", "Extension not found.", 404);
  return result.data;
}

/** O teto alcança os bytes lidos, inclusive quando o cabeçalho mente ou está ausente. */
export async function readExtensionBody(request: Request, maxBytes: number): Promise<Uint8Array> {
  const contentType = request.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase();
  if (contentType !== "application/json") {
    throw new ExtensionServiceError("validation_failed", "Send a JSON document.", 415);
  }
  if (
    request.headers.get("content-encoding") &&
    request.headers.get("content-encoding")?.toLowerCase() !== "identity"
  ) {
    throw new ExtensionServiceError("validation_failed", "Send the document without compression.", 415);
  }
  const declared = request.headers.get("content-length");
  if (declared && (!/^\d+$/.test(declared) || Number(declared) > maxBytes)) {
    await request.body?.cancel().catch(() => undefined);
    throw new ExtensionError("extension_payload_too_large");
  }
  if (!request.body)
    throw new ExtensionServiceError("validation_failed", "The document is empty.", 422);

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(
        new ExtensionServiceError(
          "request_timeout",
          "The upload was interrupted. Try again.",
          408,
        ),
      );
      void reader.cancel().catch(() => undefined);
    }, 15_000);
  });
  try {
    while (true) {
      const chunk = await Promise.race([reader.read(), deadline]);
      if (chunk.done) break;
      length += chunk.value.byteLength;
      if (length > maxBytes) throw new ExtensionError("extension_payload_too_large");
      chunks.push(chunk.value);
    }
    const body = new Uint8Array(length);
    let offset = 0;
    for (const chunk of chunks) {
      body.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return body;
  } finally {
    clearTimeout(timer);
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

export function extensionFailure(error: unknown, locale: Idioma = "en"): Response {
  const requestId = randomUUID();
  const t = (text: string) => traduzir(text, locale);
  if (error instanceof ExtensionServiceError) {
    return fail(error.code, t(error.message), error.status, { requestId });
  }
  if (error instanceof ExtensionError) {
    const status =
      error.code === "extension_download_failed"
        ? 503
        : error.code === "extension_payload_too_large"
          ? 413
          : 422;
    return fail(error.code, t(error.message), status, { requestId });
  }
  if (error instanceof z.ZodError) {
    return fail("validation_failed", t("Check the request details and try again."), 422, {
      requestId,
    });
  }
  // Mensagem de banco/rede/documento pode conter dados brutos; não vai a log nem à UI.
  logger.error("[extensions] operação sem resultado confirmado", { requestId });
  return fail(
    "upstream_unavailable",
    t("We couldn't confirm the result. Check the history before repeating the request."),
    503,
    { requestId },
  );
}
