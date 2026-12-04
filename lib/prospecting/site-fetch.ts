import { lookup as lookupDns } from "node:dns/promises";
import { isIP } from "node:net";

import {
  assertSafeResolvedDestination,
  isSpecialIp,
} from "@/lib/automation/outbound-ip";
import {
  derivarClasse,
  detectarConstrutor,
  hostDeSite,
  MINIMO_CHARS_PAGINA_REAL,
  montarChecklist,
  statusBloqueiaMedicao,
  vereditoPuro,
  type ErroDeRede,
  type SiteEnrichment,
} from "@/lib/prospecting/site-classify";
import {
  conteudoDoTitulo,
  conteudosDeH1H2,
  descricaoComConteudoAntes,
  descricaoComNomeAntes,
  semBlocosDeScript,
  semTags,
  temLinkComHrefHttp,
} from "@/lib/prospecting/leitura-do-html";
import { LIMITE_TENTATIVAS } from "@/lib/prospecting/site-efetivo";

const TIMEOUT_MS = 8000;
const MAX_REDIRECTS = 5;
const MAX_BODY_BYTES = 200_000;
const LIMIT_SLOW_MS = 5000;
const MAX_CHARS_SUMMARY = 1200;
export const PRAZO_DO_LOTE_MS = 60_000;
const UA_BROWSER =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36";

export function enderecoInterno(ip: string): boolean {
  const target = ip.replace(/^\[(.*)\]$/, "$1");
  if (isIP(target) === 0) return false;
  return isSpecialIp(target);
}

/** Guarda SSRF — parte pura (sem DNS): sintaxe, protocolo e credencial. */
export function recusarSSRF(url: string | null | undefined): string | null {
  if (!url || url.trim() === "") return "url-invalida";
  let parsed: URL;
  try {
    parsed = new URL(url.trim());
  } catch {
    return "url-invalida";
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return "protocolo-bloqueado";
  if (parsed.username !== "" || parsed.password !== "") return "credencial-na-url";
  const host = parsed.hostname.replace(/^\[(.*)\]$/, "$1");
  if (host.toLowerCase() === "localhost") return "rede-interna";
  if (isIP(host) !== 0) return isSpecialIp(host) ? "rede-interna" : null;
  return null;
}

function isFailureOfDns(error: unknown): boolean {
  const text = String((error as { cause?: unknown })?.cause ?? error).toLowerCase();
  return (
    text.includes("getaddrinfo") ||
    text.includes("enotfound") ||
    text.includes("eai_again") ||
    text.includes("nameresolution")
  );
}

function codeSsl(errorLocal: unknown): string | null {
  const causeLocal = String(
    (errorLocal as { cause?: { code?: string; message?: string } })?.cause?.code ??
      (errorLocal as { cause?: { message?: string } })?.cause?.message ??
      (errorLocal as Error)?.message ??
      "",
  );
  const m = /(CERT_[A-Z_]+|DEPTH_ZERO_SELF_SIGNED_CERT|UNABLE_TO_VERIFY_LEAF_SIGNATURE|ERR_TLS_CERT_ALTNAME_INVALID)/.exec(
    causeLocal,
  );
  return m?.[1] ?? null;
}

export type VerificadorDeHost = (hostname: string) => Promise<void>;

export type FuncaoLookup = (
  hostname: string,
  options: { all: true },
) => Promise<Array<{ address: string }>>;

export function criarVerificadorPadrao(lookupFn: FuncaoLookup = lookupDns): VerificadorDeHost {
  return async (hostname: string) => {
    const literal = hostname.replace(/^\[(.*)\]$/, "$1");
    if (isIP(literal) !== 0) return assertSafeResolvedDestination(hostname);
    try {
      await lookupFn(hostname, { all: true });
    } catch (errorLocal2) {
      if ((errorLocal2 as { code?: string } | null)?.code === "ENOTFOUND") {
        throw new Error("unsafe_url:dns_nxdomain");
      }
      throw new Error("unsafe_url:dns_failed");
    }
    return assertSafeResolvedDestination(hostname);
  };
}

const verifierDefault: VerificadorDeHost = criarVerificadorPadrao();

async function hostReleased(
  url: string,
  verify: VerificadorDeHost = verifierDefault,
): Promise<string | null> {
  const lockPure = recusarSSRF(url);
  if (lockPure) return lockPure === "url-invalida" ? "url-invalida" : "rede-interna";
  try {
    await verify(new URL(url).hostname);
  } catch (errorLocal3) {
    const messageLocal = errorLocal3 instanceof Error ? errorLocal3.message : String(errorLocal3);
    return messageLocal.includes("unsafe_url:") ? messageLocal : "rede-interna";
  }
  return null;
}

async function readLimited(res: Response): Promise<string> {
  const reader = res.body?.getReader();
  if (!reader) return "";
  const decoder = new TextDecoder();
  let received = 0;
  let textLocal = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    received += value.byteLength;
    if (received > MAX_BODY_BYTES) {
      await reader.cancel().catch(() => undefined);
      break;
    }
    textLocal += decoder.decode(value, { stream: true });
  }
  textLocal += decoder.decode();
  return textLocal.slice(0, MAX_BODY_BYTES);
}

interface Search {
  finalUrl: string;
  status: number;
  html: string;
  ms: number;
  desafioAntiRobo?: boolean;
}

function measurementBlocked(b: Pick<Search, "status" | "desafioAntiRobo">): boolean {
  return statusBloqueiaMedicao(b.status) || b.desafioAntiRobo === true;
}

async function search(
  urlInitial: string,
  fetchFn: typeof fetch = fetch,
  verifyLocal: VerificadorDeHost = verifierDefault,
): Promise<Search> {
  let current = urlInitial.startsWith("http://") || urlInitial.startsWith("https://")
    ? urlInitial
    : `https://${urlInitial}`;
  const t0 = Date.now();
  for (let skip = 0; skip <= MAX_REDIRECTS; skip++) {
    const lock = await hostReleased(current, verifyLocal);
    if (lock) throw Object.assign(new Error(lock), { bloqueioSSRF: lock });
    const res = await fetchFn(current, {
      redirect: "manual",
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { "User-Agent": UA_BROWSER },
    });
    const destination = res.headers.get("location");
    if (res.status >= 300 && res.status < 400 && destination) {
      await res.body?.cancel().catch(() => undefined);
      current = new URL(destination, current).href;
      continue;
    }
    const html = await readLimited(res);
    return {
      finalUrl: res.url || current,
      status: res.status,
      html,
      ms: Date.now() - t0,
      desafioAntiRobo: !!res.headers.get("cf-mitigated"),
    };
  }
  throw new Error("redirects-demais");
}

async function httpsOpens(
  urlHttp: string,
  fetchFn: typeof fetch,
  verifyLocal2: VerificadorDeHost,
): Promise<boolean> {
  try {
    const targetLocal = new URL(urlHttp);
    targetLocal.protocol = "https:";
    const r = await search(targetLocal.href, fetchFn, verifyLocal2);
    return r.status < 400 && r.finalUrl.toLowerCase().startsWith("https://");
  } catch {
    return false;
  }
}

function normalize(textLocal2: string | null): string | null {
  return textLocal2 ? textLocal2.replace(/\s+/g, " ").trim() || null : null;
}

function mountSummary(html: string): string | null {
  const parts: string[] = [];
  const title = normalize(conteudoDoTitulo(html));
  if (title) parts.push(`Title: ${title}`);
  const description =
    normalize(descricaoComNomeAntes(html)) ?? normalize(descricaoComConteudoAntes(html));
  if (description) parts.push(`Description: ${description}`);
  const headersLocal = conteudosDeH1H2(html)
    .map((c) => semTags(c).replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .slice(0, 6);
  if (headersLocal.length > 0) parts.push(`Headers: ${headersLocal.join(" | ")}`);
  const bodyLocal = textoVisivel(html).slice(0, MAX_CHARS_SUMMARY);
  if (bodyLocal) parts.push(`Trecho: ${bodyLocal}`);
  if (parts.length === 0) return null;
  return parts.join("\n").slice(0, MAX_CHARS_SUMMARY);
}

export function textoVisivel(html: string): string {
  return semTags(semBlocosDeScript(html || ""))
    .replace(/\s+/g, " ")
    .trim();
}

function yearOutdated(html: string): string | null {
  const years = [...html.matchAll(/(?:©|&copy;|copyright)\D{0,20}(20\d{2})/gi)]
    .map((m) => Number(m[1]))
    .filter((n) => Number.isInteger(n));
  if (years.length === 0) return null;
  const recent = Math.max(...years);
  const currentLocal = new Date().getFullYear();
  return recent <= currentLocal - 2 ? `sem-atualizacao-desde-${recent}` : null;
}

export async function auditarSite(
  url: string,
  nowIso: string,
  fetchFn: typeof fetch = fetch,
  verifyLocal3: VerificadorDeHost = verifierDefault,
  attemptsPreviousItems = 0,
): Promise<SiteEnrichment> {
  const pure = vereditoPuro(url, nowIso);
  if (pure) return { ...pure, tentativas: attemptsPreviousItems };
  const failure = (
    classLocal: SiteEnrichment["classe"],
    problems: string[] = [],
    provisional = false,
    attempts = attemptsPreviousItems,
  ): SiteEnrichment => ({
    ver: 1, classe: classLocal, problemas: problems, checklist: { tem: [], falta: [] },
    final_url: null, http_status: null, tempo_ms: 0,
    conteudo_resumo: null, pagespeed: null, verificado_em: nowIso,
    provisorio: provisional, tentativas: attempts,
  });
  const notMeasured = (
    attemptsLocal: number,
    problem: "medicao-bloqueada" | "medicao-instavel",
  ): SiteEnrichment =>
    failure("nao-medido", [problem], attemptsLocal + 1 < LIMITE_TENTATIVAS, attemptsLocal + 1);

  const retry = async (): Promise<SiteEnrichment> => {
    let searchLocal: Search;
    try {
      searchLocal = await search(url, fetchFn, verifyLocal3);
    } catch (errorLocal4) {
      const lockLocal = (errorLocal4 as { bloqueioSSRF?: string })?.bloqueioSSRF ?? "";
      if (lockLocal === "url-invalida" || lockLocal === "rede-interna" || lockLocal.includes("private_ip")) {
        return failure("fora-do-ar", ["fora-do-ar"]);
      }
      if (lockLocal.includes("dns_nxdomain")) {
        return failure("fora-do-ar", ["dns-morto"], false, attemptsPreviousItems + 1);
      }
      if (lockLocal.includes("dns_")) return notMeasured(attemptsPreviousItems, "medicao-instavel");
      const messageLocal2 = errorLocal4 instanceof Error ? errorLocal4.message : String(errorLocal4);
      if (messageLocal2 === "redirects-demais") return failure("site-ruim", []);
      if (codeSsl(errorLocal4)) return failure("ssl-invalido", ["ssl-invalido"]);
      if (isFailureOfDns(errorLocal4)) return notMeasured(attemptsPreviousItems, "medicao-instavel");
      await new Promise((r) => setTimeout(r, 1000));
      try {
        searchLocal = await search(url, fetchFn, verifyLocal3);
      } catch {
        return notMeasured(attemptsPreviousItems, "medicao-instavel");
      }
    }

    const html = searchLocal.html;
    const lowercase = html.toLowerCase();
    const problemsLocal: string[] = [];
    if (searchLocal.status >= 400) {
      if (measurementBlocked(searchLocal)) return notMeasured(attemptsPreviousItems, "medicao-bloqueada");
      return {
        ver: 1, classe: "site-ruim", problemas: [`http-${searchLocal.status}`],
        checklist: montarChecklist(html), final_url: searchLocal.finalUrl.slice(0, 500),
        http_status: searchLocal.status, tempo_ms: searchLocal.ms,
        conteudo_resumo: mountSummary(html), pagespeed: null, verificado_em: nowIso,
        provisorio: false, tentativas: attemptsPreviousItems,
      };
    }
    if (searchLocal.ms > LIMIT_SLOW_MS) problemsLocal.push("lento");
    if (searchLocal.finalUrl.toLowerCase().startsWith("http://")) {
      problemsLocal.push((await httpsOpens(searchLocal.finalUrl, fetchFn, verifyLocal3)) ? "http-sem-redirecionar" : "sem-https");
    }
    else if (/\ssrc=["']http:\/\//i.test(html) || temLinkComHrefHttp(html)) problemsLocal.push("conteudo-misto");
    if (!lowercase.includes("viewport")) problemsLocal.push("nao-mobile");
    if (html.trim().length < MINIMO_CHARS_PAGINA_REAL) problemsLocal.push("quase-vazia");
    const builder = detectarConstrutor(searchLocal.finalUrl, html);
    if (builder) problemsLocal.push(`construtor-${builder}`);
    const stopped = yearOutdated(html);
    if (stopped) problemsLocal.push(stopped);

    const checklist = montarChecklist(html, {
      inconclusivo: builder !== null && textoVisivel(html).length < MINIMO_CHARS_PAGINA_REAL,
    });

    const errorLocal5: ErroDeRede | undefined = undefined;
    const classLocal2 = derivarClasse({
      agregador: false,
      semSite: false,
      erro: errorLocal5,
      urlFinal: searchLocal.finalUrl,
      problemas: problemsLocal,
    });

    return {
      ver: 1, classe: classLocal2, problemas: problemsLocal,
      checklist, final_url: searchLocal.finalUrl.slice(0, 500),
      http_status: searchLocal.status, tempo_ms: searchLocal.ms,
      conteudo_resumo: mountSummary(html), pagespeed: null, verificado_em: nowIso,
      provisorio: false, tentativas: attemptsPreviousItems,
    };
  };

  try {
    return await retry();
  } catch {
    return failure("nao-medido", ["medicao-instavel"], false, attemptsPreviousItems + 1);
  }
}

export {
  deveReverificar,
  INTERVALO_MINIMO_ENTRE_TENTATIVAS_MIN,
  LIMITE_TENTATIVAS,
} from "@/lib/prospecting/site-efetivo";

export async function auditarSites(
  urls: string[],
  nowIsoLocal: string,
  parallelism = 6,
  fetchFn: typeof fetch = fetch,
  verifyLocal4: VerificadorDeHost = verifierDefault,
  attemptsPreviousItemsLocal: number[] | number = 0,
  deadlineMs = PRAZO_DO_LOTE_MS,
): Promise<SiteEnrichment[]> {
  const outputs: SiteEnrichment[] = new Array(urls.length);
  const abortControllerOfBatch = new AbortController();
  const clockOfBatch = setTimeout(() => abortControllerOfBatch.abort(), deadlineMs);
  const previousOf = (i: number) =>
    Array.isArray(attemptsPreviousItemsLocal) ? (attemptsPreviousItemsLocal[i] ?? 0) : attemptsPreviousItemsLocal;
  const provisionalOf = (i: number): SiteEnrichment => {
    const previous = previousOf(i);
    return {
      ver: 1, classe: "nao-medido", problemas: ["medicao-instavel"],
      checklist: { tem: [], falta: [] }, final_url: null, http_status: null,
      tempo_ms: 0, conteudo_resumo: null, pagespeed: null, verificado_em: nowIsoLocal,
      provisorio: true, tentativas: previous,
    };
  };
  let next = 0;
  const workers = Array.from({ length: Math.max(1, Math.min(parallelism, urls.length)) }, async () => {
    for (;;) {
      const i = next++;
      if (i >= urls.length) break;
      if (abortControllerOfBatch.signal.aborted) {
        outputs[i] = provisionalOf(i);
        continue;
      }
      const previousLocal = previousOf(i);
      try {
        outputs[i] = await Promise.race([
          auditarSite(urls[i]!, nowIsoLocal, fetchFn, verifyLocal4, previousLocal),
          new Promise<SiteEnrichment>((resolve) => {
            abortControllerOfBatch.signal.addEventListener(
              "abort",
              () => resolve(provisionalOf(i)),
              { once: true },
            );
          }),
        ]);
      } catch {
        outputs[i] = {
          ver: 1, classe: "nao-medido", problemas: ["medicao-instavel"],
          checklist: { tem: [], falta: [] }, final_url: null, http_status: null,
          tempo_ms: 0, conteudo_resumo: null, pagespeed: null, verificado_em: nowIsoLocal,
          provisorio: true, tentativas: previousLocal + 1,
        };
      }
    }
  });
  try {
    await Promise.all(workers);
  } finally {
    clearTimeout(clockOfBatch);
  }
  return outputs;
}

export { hostDeSite };
