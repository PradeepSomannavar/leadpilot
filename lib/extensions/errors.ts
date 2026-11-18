export const EXTENSION_ERROR_CODES = [
  "extension_invalid_package",
  "extension_incompatible",
  "extension_download_failed",
  "extension_unsafe_origin",
  "extension_digest_mismatch",
  "extension_payload_too_large",
] as const;

export type ExtensionErrorCode = (typeof EXTENSION_ERROR_CODES)[number];

const PUBLIC_MESSAGES: Record<ExtensionErrorCode, string> = {
  extension_invalid_package: "The extension package is invalid.",
  extension_incompatible: "The extension isn't compatible with this installation.",
  extension_download_failed: "We couldn't download the extension package.",
  extension_unsafe_origin: "The catalog source isn't allowed.",
  extension_digest_mismatch: "The downloaded package doesn't match the admitted catalog.",
  extension_payload_too_large: "The extension file exceeds the allowed limit.",
};

/** Erro estável de domínio. A mensagem pública nunca incorpora bytes ou texto do pacote. */
export class ExtensionError extends Error {
  readonly code: ExtensionErrorCode;

  constructor(code: ExtensionErrorCode, options?: ErrorOptions) {
    super(PUBLIC_MESSAGES[code], options);
    this.name = "ExtensionError";
    this.code = code;
  }
}

export function isExtensionError(error: unknown): error is ExtensionError {
  return error instanceof ExtensionError;
}

const CODIGO_DE_CAUSA = /^[A-Za-z0-9_]{1,40}$/;

/**
 * O que da causa de uma falha pode ir a log e auditoria: um código de forma estável e um
 * status inteiro. A causa pode carregar texto do servidor remoto ou do pacote, e esse
 * texto nunca sai daqui. Os dois campos vêm sempre, nulos quando não há o que dizer —
 * ausência registrada, não omitida.
 */
export function causaSegura(error: unknown): { cause_code: string | null; cause_status: number | null } {
  const cause = error instanceof Error ? error.cause : undefined;
  if (typeof cause !== "object" || cause === null) return { cause_code: null, cause_status: null };
  const { code, status } = cause as { code?: unknown; status?: unknown };
  return {
    cause_code: typeof code === "string" && CODIGO_DE_CAUSA.test(code) ? code : null,
    cause_status: typeof status === "number" && Number.isInteger(status) ? status : null,
  };
}
