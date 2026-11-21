/** Scrub compartilhado da telemetria (issue #100). */

/** O PERFIL DO PAÍS entra aqui pela porta que a issue #2418 abriu: */
import { PERFIS_DO_PAIS, type PadraoDePiiDoPais } from "@/lib/legal/perfil-do-pais";

/** Tipos estruturais mínimos, em vez de importar de `@sentry/core`. */
type EventLike = {
  // `unknown` de propósito nos campos que o Sentry tipa mais largo que string
  // (`query_string` é `string | Record<string,string> | Array<[string,string]>`). …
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
/** Formato do span no Sentry 11 (streaming): `description` virou `name`, `data` virou `attributes`. */
type SpanLike = { name?: string; attributes?: Record<string, unknown> };
type BreadcrumbLike = { message?: string; data?: Record<string, unknown> };

/** Header sensível por PADRÃO, não por lista fechada. */
const SENSITIVE_HEADER =
  /authorization|cookie|api[-_]?key|token|secret|password|credential|forwarded|-ip\b|remote-|^via$/i;

export function isSensitiveHeader(name: string): boolean {
  return SENSITIVE_HEADER.test(name);
}

/**
 * UUID tem forma exata (8-4-4-4-12 em hexadecimal) e é identificador de
 * depuração, não dado do titular.
 */
const UUID = /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i;

/**
 * Os padrões de PII declarados nos perfis do país, de TODOS os perfis
 * conhecidos, lidos a cada chamada:
 */
function padroesDoPerfil(): readonly PadraoDePiiDoPais[] {
  return Object.values(PERFIS_DO_PAIS).flatMap((perfil) => perfil.padroesDePii);
}

/**
 * Os padrões do perfil que têm de vir ANTES da cadeia de telefone/CPF — pela
 * mesma razão do `apikey` e do UUID, que já moram lá:
 */
const PERFIL_VEM_ANTES = new Set(["iban"]);

/** Aplica os padrões do perfil, na fase escolhida, com marcador do próprio perfil. */
function aplicarPadroesDoPerfil(texto: string, fase: "antes" | "depois"): string {
  let saida = texto;
  for (const padrao of padroesDoPerfil()) {
    if ((fase === "antes") !== PERFIL_VEM_ANTES.has(padrao.tipo)) continue;
    saida = saida.replace(new RegExp(padrao.fonte, "g"), padrao.marcador);
  }
  return saida;
}

/**
 * O telefone brasileiro. O segundo é o mesmo padrão como era antes do #2418
 * (separador depois do `55` só espaço), usado só com `perfisDePais: false`.
 */
const TELEFONE_BR =
  /(^|[^\w-])(?:\+?55[\s.-]?)?(?:\(?\d{2}\)?[-.\s]?)?(?:9[-.\s]?\d{4}|\d{4,5})[-.\s]?\d{4}(?![\w-])/g;
const TELEFONE_BR_ANTES_DO_2418 =
  /(^|[^\w-])(?:\+?55\s?)?(?:\(?\d{2}\)?[-.\s]?)?(?:9[-.\s]?\d{4}|\d{4,5})[-.\s]?\d{4}(?![\w-])/g;

/**
 * `perfisDePais: false` devolve a saída de ANTES do #2418: sem os padrões dos
 * perfis e com o `+55` aceitando só espaço depois dele.
 */
export interface OpcoesDoScrub {
  perfisDePais?: boolean;
}

export function scrubMessage(input: string, { perfisDePais = true }: OpcoesDoScrub = {}): string {
  return input
    // Chave do Jev (`apikey_<hex>_<hex>`) solta no texto. PRIMEIRO, porque os
    // padrões de CPF e telefone abaixo comeriam pedaços numéricos dela e
    // deixariam o resto passar.
    .replace(/apikey_[A-Za-z0-9_]{16,}/g, "[CHAVE]")
    // Chaves dos provedores de cobrança (spec da cobrança do revendedor §6):
    // Stripe secreta, restrita e publicável (sk_/rk_/pk_, de live e de test), o
    // segredo do webhook (whsec_) e a chave do Asaas ($aact_, base64 que pode
    // ter `+`, `/`, `=` e `:` no meio — cortar no primeiro deles vazaria o
    // resto). Também ANTES de CPF e telefone, pelo mesmo motivo da chave acima.
    .replace(/\b(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]{8,}/g, "[CHAVE]")
    .replace(/\bwhsec_[\w+/=]{8,}/g, "[CHAVE]")
    .replace(/\$aact_[\w+/=:-]{8,}/g, "[CHAVE]")
    // E-mail antes dos números, para o telefone não comer dígito de dentro do
    // endereço e deixar o resto dele passar.
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, "[EMAIL]")
    .split(UUID)
    .map((trecho, i) => (i % 2 === 1 ? trecho : apagarCpfETelefone(trecho, perfisDePais)))
    .join("");
}

function apagarCpfETelefone(trecho: string, perfisDePais: boolean): string {
  // O IBAN (e o que mais o `PERFIL_VEM_ANTES` declarar) primeiro: a cadeia de
  // telefone comeria os blocos de 4 dígitos dele por dentro.
  const comIban = perfisDePais ? aplicarPadroesDoPerfil(trecho, "antes") : trecho;
  const aposCadeia = comIban
    // Números em formato internacional (+DDI), ANTES de tudo: sem esta
    // passada o `+351912345678` caía no padrão de CPF e saía como
    // `+[CPF]8` (issue #2345). Cobre `+351912345678` e `+351 912 345 678`;
    // os +55 ficam com o padrão brasileiro logo abaixo — o `(?!55)` cumpre
    // isso e mantém o número brasileiro saindo exatamente como antes. O último
    // bloco é `\d{3,}`, não `\d{3,4}`, para não sobrar dígito no fim de número
    // estrangeiro (`+49 30 12345678` saía `[PHONE]8`). Sem as duas peças,
    // `+55 11 987654321` saía `[PHONE]21`.
      .replace(/\+(?!55)\d{1,3}[\s.-]?\(?\d{2,3}\)?[\s.-]?\d{3}[\s.-]?\d{3,}/g, "[PHONE]")
      // Telefone como se escreve no Brasil: +55 opcional, DDD opcional (com ou
      // sem parênteses), 8 ou 9 dígitos (o 9 da frente pode vir solto), e hífen,
      // ponto, espaço ou nada entre os blocos — `11-98765-4321` e `11.98765.4321`
      // saíam inteiros enquanto a tela prometia apagar o telefone. Com 8 dígitos
      // o padrão é curto, e a borda (`[^\w-]` antes, `(?![\w-])` depois) o tira de
      // dentro de hash: sem ela, 1.390 de 5.000 SHA-1 saíam alterados. Os dois
      // padrões de baixo seguem pegando o número colado em outro texto.
      // O separador depois do `55` é `[\s.-]`, não `\s`: sem isso `+55-11-98765-4321`
      // saía inteiro e `+55.11.98765.4321` saía `+55.[PHONE]` (#2418).
      .replace(perfisDePais ? TELEFONE_BR : TELEFONE_BR_ANTES_DO_2418, "$1[PHONE]")
      // CPF com qualquer separador entre os blocos (ponto, espaço, hífen ou nada):
      // `123 456 789 09` e `123.456.789.09` também são CPF de quem digita rápido.
      .replace(/\d{3}[.\s-]?\d{3}[.\s-]?\d{3}[.\s-]?\d{2}/g, "[CPF]")
      // 9 dígitos em três blocos (`123 456 789`) — o NIF português e o telemóvel
      // nacional. Vem DEPOIS do CPF para não partir um CPF separado
      // (`123.456.789-09`) em `[PHONE]-09`.
      .replace(/\b\d{3}[.\s-]\d{3}[.\s-]\d{3}\b/g, "[PHONE]")
      .replace(/\+?\d{2}\s?\d{4,5}-?\d{4}/g, "[PHONE]");

  // Depois da cadeia, os padrões do perfil completam o que ela não cobre: NIF
  // com prefixo `PT`, código postal PT, IBAN de quem digitou sem espaço.
  return perfisDePais ? aplicarPadroesDoPerfil(aposCadeia, "depois") : aposCadeia;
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
export function urlComCredencial(input: string): boolean {
  if (input.search(CREDENTIAL_PATH) >= 0) return true;
  let url: URL;
  try {
    url = new URL(input, "http://x");
  } catch {
    return false;
  }
  const nomes = [...url.searchParams.keys(), ...new URLSearchParams(url.hash.slice(1)).keys()];
  return nomes.some((nome) => CREDENTIAL_PARAM.test(nome));
}

/** Redige credencial de path e valor de query string, preservando as CHAVES da query. */
export function scrubUrl(input: string): string {
  const withoutToken = input.replace(CREDENTIAL_PATH, "$1[TOKEN]");
  // O `^` da alternância não é adorno: o Sentry preenche `request.query_string`
  // com a query CRUA, sem o `?` na frente (`sig=abc`, não `?sig=abc`).
  const withoutQueryValues = withoutToken.replace(
    /(^|[?&])([^=&#\s]+)=[^&#\s]*/g,
    "$1$2=[REDACTED]",
  );
  return scrubMessage(withoutQueryValues);
}

/** Atributos de span/trace que carregam URL crua na convenção OpenTelemetry. */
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

/**
 * No span, header vira atributo `http.request.header.<nome>` (valor em array no
 * Sentry 11). O mesmo padrão de `isSensitiveHeader` decide quais saem.
 */
const HEADER_ATTRIBUTE = /^http\.(request|response)\.header\.(.+)$/;

/**
 * Atributo de span que é dado do titular, e não metadado: o corpo (o
 * `requestData` anexa `http.request.body.data` com o que houver no escopo, sem …
 */
const TITULAR_ATTRIBUTE = /^(http\.(request|response)\.body\.data|user\..+|client\.address)$/;

function scrubSpanAttributes(attributes: Record<string, unknown> | undefined): void {
  if (!attributes) return;
  scrubAttributes(attributes);
  for (const key of Object.keys(attributes)) {
    const header = HEADER_ATTRIBUTE.exec(key)?.[2];
    if ((header && isSensitiveHeader(header)) || TITULAR_ATTRIBUTE.test(key)) {
      delete attributes[key];
    }
  }
}

function scrubHeaders(headers: unknown): void {
  if (!headers || typeof headers !== "object") return;
  const record = headers as Record<string, string>;
  for (const key of Object.keys(record)) {
    if (isSensitiveHeader(key)) delete record[key];
    // O `Referer` é a URL da página anterior — com o token dela, se tinha um.
    else if (/^referer$/i.test(key) && typeof record[key] === "string") {
      record[key] = scrubUrl(record[key]);
    }
  }
}

/** Limpa os campos do evento de erro que carregam URL ou dado do titular. */
function scrubEventUrls<T extends EventLike>(event: T): T {
  if (event.request) {
    scrubHeaders(event.request.headers);
    if (typeof event.request.url === "string") {
      event.request.url = scrubUrl(event.request.url);
    }
    if (typeof event.request.query_string === "string") {
      event.request.query_string = scrubUrl(event.request.query_string);
    }
    // Corpo e cookies não saem, nem se o SDK os anexar: o `requestData` do
    // Sentry 11 anexa o corpo que estiver no escopo sem olhar `httpBodies` …
    delete event.request.data;
    delete event.request.cookies;
  }
  // Não chamamos `setUser`; o que chega aqui é o que o SDK INFERIU (IP). Se um
  // dia for preciso identificar usuário no Sentry, é decisão de LGPD, não default.
  delete event.user;
  if (typeof event.transaction === "string") {
    event.transaction = scrubUrl(event.transaction);
  }
  scrubAttributes(event.contexts?.trace?.data);
  return event;
}

/**
 * Os hooks, prontos para espalhar dentro do `Sentry.init` de cada runtime (via
 * `opcoesDePrivacidade`, em `./privacidade`).
 */
export const sentryScrubHooks = {
  beforeSend<T extends EventLike>(event: T): T {
    scrubEventUrls(event);
    // `scrubUrl`, não só `scrubMessage`: mensagem de erro carrega URL (erro de
    // fetch, de rota), e o token do path saía nela — medido pelo SDK.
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
    // `from`/`to` são da navegação (troca de rota): a rota de onde se saiu pode
    // ter o token no path.
    const data = breadcrumb.data;
    for (const campo of ["url", "from", "to"]) {
      const valor = data?.[campo];
      if (data && typeof valor === "string") data[campo] = scrubUrl(valor);
    }
    return breadcrumb;
  },
};
