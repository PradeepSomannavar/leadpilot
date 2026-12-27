
import { COUNTRY_PROFILES, type CountryPiiPattern } from "@/lib/legal/country-profile";

type EventLike = {
  request?: {
    url?: unknown;
    query_string?: unknown;
    headers?: unknown;
    data?: unknown;
    cookies?: unknown;
  };
  user?: unknown;
  transaction?: string;
  contexts?: { trace?: { data?: Record<string, unknown> } };
  message?: string;
  exception?: { values?: Array<{ value?: string }> };
};
type SpanLike = { name?: string; attributes?: Record<string, unknown> };
type BreadcrumbLike = { message?: string; data?: Record<string, unknown> };

const SENSITIVE_HEADER =
  /authorization|cookie|api[-_]?key|token|secret|password|credential|forwarded|-ip\b|remote-|^via$/i;

export function isSensitiveHeader(name: string): boolean {
  return SENSITIVE_HEADER.test(name);
}

const UUID = /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i;

function defaultsOfProfile(): readonly CountryPiiPattern[] {
  return Object.values(COUNTRY_PROFILES).flatMap((profile) => profile.padroesDePii);
}

const PROFILE_COMES_BEFORE = new Set(["iban"]);

function aplicarPadroesDoPerfil(text: string, phase: "antes" | "depois"): string {
  let output = text;
  for (const defaultLocal of defaultsOfProfile()) {
    if ((phase === "antes") !== PROFILE_COMES_BEFORE.has(defaultLocal.tipo)) continue;
    output = output.replace(new RegExp(defaultLocal.fonte, "g"), defaultLocal.marcador);
  }
  return output;
}

const PHONE_BR =
  /(^|[^\w-])(?:\+?55[\s.-]?)?(?:\(?\d{2}\)?[-.\s]?)?(?:9[-.\s]?\d{4}|\d{4,5})[-.\s]?\d{4}(?![\w-])/g;
const PHONE_BR_BEFORE_OF_2418 =
  /(^|[^\w-])(?:\+?55\s?)?(?:\(?\d{2}\)?[-.\s]?)?(?:9[-.\s]?\d{4}|\d{4,5})[-.\s]?\d{4}(?![\w-])/g;

export interface ScrubOptions {
  perfisDePais?: boolean;
}

export function scrubMessage(input: string, { perfisDePais: profilesOfCountry = true }: ScrubOptions = {}): string {
  return input
    .replace(/apikey_[A-Za-z0-9_]{16,}/g, "[CHAVE]")
    // Chaves dos provedores de cobrança (spec da cobrança do revendedor §6):
    // Stripe secreta, restrita e publicável (sk_/rk_/pk_, de live e de test), o
    // segredo do webhook (whsec_) e a chave do Asaas ($aact_, base64 que pode
    // ter `+`, `/`, `=` e `:` no meio — cortar no primeiro deles vazaria o
    // resto). Também ANTES de CPF e telefone, pelo mesmo motivo da chave acima.
    .replace(/\b(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]{8,}/g, "[CHAVE]")
    .replace(/\bwhsec_[\w+/=]{8,}/g, "[CHAVE]")
    .replace(/\$aact_[\w+/=:-]{8,}/g, "[CHAVE]")
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, "[EMAIL]")
    .split(UUID)
    .map((excerpt, i) => (i % 2 === 1 ? excerpt : deleteCpfAndPhone(excerpt, profilesOfCountry)))
    .join("");
}

function deleteCpfAndPhone(excerptLocal: string, profilesOfCountryLocal: boolean): string {
  const withIban = profilesOfCountryLocal ? aplicarPadroesDoPerfil(excerptLocal, "antes") : excerptLocal;
  const afterChain = withIban
      .replace(/\+(?!55)\d{1,3}[\s.-]?\(?\d{2,3}\)?[\s.-]?\d{3}[\s.-]?\d{3,}/g, "[PHONE]")
      .replace(profilesOfCountryLocal ? PHONE_BR : PHONE_BR_BEFORE_OF_2418, "$1[PHONE]")
      .replace(/\d{3}[.\s-]?\d{3}[.\s-]?\d{3}[.\s-]?\d{2}/g, "[CPF]")
      .replace(/\b\d{3}[.\s-]\d{3}[.\s-]\d{3}\b/g, "[PHONE]")
      .replace(/\+?\d{2}\s?\d{4,5}-?\d{4}/g, "[PHONE]");

  return profilesOfCountryLocal ? aplicarPadroesDoPerfil(afterChain, "depois") : afterChain;
}

/** Rotas cujo último segmento é CREDENCIAL, não identificador. */
const CREDENTIAL_PATH =
  /(\/api\/v1\/webhooks\/[^/?#\s]+\/|\/team\/accept-invite\/)[^/?#\s]+/g;

/** Parâmetro de query (ou de fragmento) que carrega credencial: `token_hash`, `code`… */
const CREDENTIAL_PARAM = /token|code|secret|password|otp|^sig$/i;

/**
 * A URL carrega credencial: no path (as rotas acima) ou num parâmetro com nome de
 * credencial.
 */
export function urlWithCredential(input: string): boolean {
  if (input.search(CREDENTIAL_PATH) >= 0) return true;
  let url: URL;
  try {
    url = new URL(input, "http://x");
  } catch {
    return false;
  }
  const names = [...url.searchParams.keys(), ...new URLSearchParams(url.hash.slice(1)).keys()];
  return names.some((nameLocal) => CREDENTIAL_PARAM.test(nameLocal));
}

/** Redige credencial de path e valor de query string, preservando as CHAVES da query. */
export function scrubUrl(input: string): string {
  const withoutToken = input.replace(CREDENTIAL_PATH, "$1[TOKEN]");
  const withoutQueryValues = withoutToken.replace(
    /(^|[?&])([^=&#\s]+)=[^&#\s]*/g,
    "$1$2=[REDACTED]",
  );
  return scrubMessage(withoutQueryValues);
}

const URL_ATTRIBUTES = [
  "sentry.segment.name",
  "url.full",
  "url.path",
  "url.query",
  "http.url",
  "http.target",
  "http.request.url",
];

function scrubAttributes(data: Record<string, unknown> | undefined): void {
  if (!data) return;
  for (const key of URL_ATTRIBUTES) {
    const value = data[key];
    if (typeof value === "string") data[key] = scrubUrl(value);
  }
}

const HEADER_ATTRIBUTE = /^http\.(request|response)\.header\.(.+)$/;

const HOLDER_ATTRIBUTE = /^(http\.(request|response)\.body\.data|user\..+|client\.address)$/;

function scrubSpanAttributes(attributes: Record<string, unknown> | undefined): void {
  if (!attributes) return;
  scrubAttributes(attributes);
  for (const key of Object.keys(attributes)) {
    const header = HEADER_ATTRIBUTE.exec(key)?.[2];
    if ((header && isSensitiveHeader(header)) || HOLDER_ATTRIBUTE.test(key)) {
      delete attributes[key];
    }
  }
}

function scrubHeaders(headers: unknown): void {
  if (!headers || typeof headers !== "object") return;
  const record = headers as Record<string, string>;
  for (const key of Object.keys(record)) {
    if (isSensitiveHeader(key)) delete record[key];
    else if (/^referer$/i.test(key) && typeof record[key] === "string") {
      record[key] = scrubUrl(record[key]);
    }
  }
}

function scrubEventUrls<T extends EventLike>(event: T): T {
  if (event.request) {
    scrubHeaders(event.request.headers);
    if (typeof event.request.url === "string") {
      event.request.url = scrubUrl(event.request.url);
    }
    if (typeof event.request.query_string === "string") {
      event.request.query_string = scrubUrl(event.request.query_string);
    }
    delete event.request.data;
    delete event.request.cookies;
  }
  delete event.user;
  if (typeof event.transaction === "string") {
    event.transaction = scrubUrl(event.transaction);
  }
  scrubAttributes(event.contexts?.trace?.data);
  return event;
}

export const sentryScrubHooks = {
  beforeSend<T extends EventLike>(event: T): T {
    scrubEventUrls(event);
    if (typeof event.message === "string") {
      event.message = scrubUrl(event.message);
    }
    if (event.exception?.values) {
      for (const ex of event.exception.values) {
        if (ex.value) ex.value = scrubUrl(ex.value);
      }
    }
    return event;
  },

  beforeSendSpan<T extends SpanLike>(span: T): T {
    if (typeof span.name === "string") {
      span.name = scrubUrl(span.name);
    }
    scrubSpanAttributes(span.attributes);
    return span;
  },

  beforeBreadcrumb<T extends BreadcrumbLike>(breadcrumb: T): T {
    if (typeof breadcrumb.message === "string") {
      breadcrumb.message = scrubUrl(breadcrumb.message);
    }
    const data = breadcrumb.data;
    for (const field of ["url", "from", "to"]) {
      const valueLocal = data?.[field];
      if (data && typeof valueLocal === "string") data[field] = scrubUrl(valueLocal);
    }
    return breadcrumb;
  },
};
