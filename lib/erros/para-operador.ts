import { translate } from "@/lib/i18n/dicionario";
import type { Idioma } from "@/lib/i18n/idiomas";
import { logger } from "@/lib/logger";

export interface DatabaseError {
  code?: string | null;
  message?: string | null;
  details?: string | null;
  hint?: string | null;
}

export const PHRASES = {
  generica: "Couldn't save. Try again.",
  sem_permissao: "Your account doesn't have permission to save this setting.",
  repetido: "A record with this data already exists.",
  referencia: "The referenced record no longer exists. Refresh the page.",
  obrigatorio: "A required field is missing. Fill it in and save again.",
  valor_invalido: "One of the values sent isn't accepted by the server.",
  espera: "Saving took longer than expected and nothing was saved. Try again.",
  cor_da_marca: "The brand color must be a six-digit hexadecimal, like #1a2b3c.",
  caminho_do_logo: "The logo path isn't accepted. Upload the image again.",
  sessao: "Your session expired. Sign in again.",
  mfa: "Confirm two-step verification.",
} as const;

export type FraseDoOperador = (typeof PHRASES)[keyof typeof PHRASES];

function byConstraint(text: string, language: Idioma): string | null {
  if (text.includes("platform_branding_accent_hex")) return translate(PHRASES.cor_da_marca, language);
  if (text.includes("platform_branding_accent_dark_hex")) {
    return translate(PHRASES.cor_da_marca, language);
  }
  if (text.includes("platform_branding_logo_path")) {
    return translate(PHRASES.caminho_do_logo, language);
  }
  if (text.includes("platform_branding_logo_dark_path")) {
    return translate(PHRASES.caminho_do_logo, language);
  }
  if (text.includes("platform_branding_favicon_path")) {
    return translate(PHRASES.caminho_do_logo, language);
  }
  return null;
}

function byCode(code: string | null | undefined, languageLocal: Idioma): string | null {
  switch (code) {
    case "42501":
      return translate(PHRASES.sem_permissao, languageLocal);
    case "23505":
      return translate(PHRASES.repetido, languageLocal);
    case "23503":
      return translate(PHRASES.referencia, languageLocal);
    case "23502":
      return translate(PHRASES.obrigatorio, languageLocal);
    case "23514":
      return translate(PHRASES.valor_invalido, languageLocal);
    case "22P02":
      return translate(PHRASES.valor_invalido, languageLocal);
    case "55P03":
    case "40001":
    case "40P01":
      return translate(PHRASES.espera, languageLocal);
    default:
      return null;
  }
}

function appearsSessionExpired(errorLocal: DatabaseError): boolean {
  const textLocal = errorLocal.message ?? "";
  return /jwt expired|invalid (jwt|claim)|session (not found|missing)|refresh.?token/i.test(textLocal);
}

export function operatorMessage(errorLocal2: DatabaseError | null | undefined, languageLocal2: Idioma = "en"): string {
  const e = errorLocal2 ?? {};
  const textLocal2 = e.message ?? "";

  const byRule = byConstraint(textLocal2, languageLocal2);
  if (byRule) return byRule;

  if (textLocal2.includes("mfa_required")) return translate(PHRASES.mfa, languageLocal2);

  if (appearsSessionExpired(e)) return translate(PHRASES.sessao, languageLocal2);

  const bySqlstate = byCode(e.code, languageLocal2);
  if (bySqlstate) return bySqlstate;

  return translate(PHRASES.generica, languageLocal2);
}

export interface ResponseOptions {
  contexto: string;
  idioma?: Idioma;
  campos?: Record<string, unknown>;
}

export function operatorResponse(
  errorLocal3: DatabaseError | null | undefined,
  options: ResponseOptions,
): { ok: false; error: string } {
  logger.error(options.contexto, {
    ...(options.campos ?? {}),
    code: errorLocal3?.code ?? null,
    detail: errorLocal3?.message ?? null,
    hint: errorLocal3?.hint ?? null,
  });
  return { ok: false, error: operatorMessage(errorLocal3, options.idioma ?? "en") };
}
