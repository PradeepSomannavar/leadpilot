

import { IDIOMA_PADRAO, parseAcceptLanguage } from "@/lib/i18n/idiomas";
import { idiomaVisivelPorCodigo } from "@/lib/i18n/registro";


export interface EnderecoAproximado {
  rua?: string;

  cidade?: string;

  regiao?: string;
}

export type MotivoDaFalha =

  | "api_desativada"

  | "chave_recusada"

  | "cota"

  | "sem_resultado"

  | "rede"
  | "desconhecido";

export type ResultadoDaGeocodificacao =
  | { ok: true; endereco: EnderecoAproximado }
  | { ok: false; motivo: MotivoDaFalha; detalhe?: string };

/** Host fixo — nunca vem de input, então não há destino a validar contra SSRF. */
export const URL_DA_GEOCODIFICACAO = "https://maps.googleapis.com/maps/api/geocode/json";


export const PONTO_DE_TESTE = { latitude: -23.5503, longitude: -46.634 };


export const TEMPO_LIMITE_MS = 2_500;

interface Component {
  long_name?: unknown;
  types?: unknown;
}

function components(result: unknown): Component[] {
  const list = (result as { address_components?: unknown } | null)?.address_components;
  return Array.isArray(list) ? (list as Component[]) : [];
}


function firstByType(results: unknown[]): Map<string, string> {
  const matches = new Map<string, string>();
  for (const r of results) {
    for (const c of components(r)) {
      const name = typeof c.long_name === "string" ? c.long_name.trim() : "";
      if (!name || !Array.isArray(c.types)) continue;
      for (const type of c.types) {
        if (typeof type === "string" && !matches.has(type)) matches.set(type, name);
      }
    }
  }
  return matches;
}


export function lerRespostaDoGoogle(body: unknown): ResultadoDaGeocodificacao {
  const r = (body ?? {}) as { status?: unknown; error_message?: unknown; results?: unknown };
  const status = typeof r.status === "string" ? r.status : "";
  const detail = typeof r.error_message === "string" ? r.error_message.slice(0, 300) : undefined;

  if (status === "ZERO_RESULTS") return { ok: false, motivo: "sem_resultado" };
  if (status === "OVER_QUERY_LIMIT" || status === "OVER_DAILY_LIMIT") return { ok: false, motivo: "cota", detalhe: detail };
  if (status === "REQUEST_DENIED") {


    const disabled = /not activated|not enabled|has not been used/i.test(detail ?? "");
    return { ok: false, motivo: disabled ? "api_desativada" : "chave_recusada", detalhe: detail };
  }
  if (status !== "OK") return { ok: false, motivo: "desconhecido", detalhe: detail ?? (status || undefined) };

  const results = Array.isArray(r.results) ? r.results : [];
  const type = firstByType(results);

  const city = type.get("administrative_area_level_2") ?? type.get("locality");
  const street = type.get("route");
  const region = withoutSuffixOfDepartment(type.get("administrative_area_level_1"));
  const address: EnderecoAproximado = {

    ...(street && !/^unnamed\b/i.test(street) ? { rua: street } : {}),
    ...(city ? { cidade: city } : {}),
    ...(region ? { regiao: region } : {}),
  };
  if (Object.keys(address).length === 0) return { ok: false, motivo: "sem_resultado" };
  return { ok: true, endereco: address };
}


function withoutSuffixOfDepartment(name: string | undefined): string | undefined {
  const clean = name?.replace(/\s+Department$/i, "").replace(/^Department of\s+/i, "").trim();
  return clean || undefined;
}


export function textoDoEnderecoAproximado(e: EnderecoAproximado): string {
  const region = e.regiao && e.regiao !== e.cidade ? e.regiao : null;
  return [e.rua, e.cidade, region].filter((p): p is string => Boolean(p)).join(", ");
}


export function idiomaDaConsulta(locale: string | null | undefined): string {
  return idiomaVisivelPorCodigo(parseAcceptLanguage(locale) ?? IDIOMA_PADRAO).tagBcp47;
}

export async function geocodificarReverso(
  key: string,
  point: { latitude: number; longitude: number },
  options: { idioma?: string; fetchImpl?: typeof fetch; tempoLimiteMs?: number } = {},
): Promise<ResultadoDaGeocodificacao> {
  const url = new URL(URL_DA_GEOCODIFICACAO);
  url.searchParams.set("latlng", `${point.latitude},${point.longitude}`);
  if (options.idioma) url.searchParams.set("language", options.idioma);


  url.searchParams.set("key", key);
  try {
    const res = await (options.fetchImpl ?? fetch)(url, {
      signal: AbortSignal.timeout(options.tempoLimiteMs ?? TEMPO_LIMITE_MS),
    });
    let body: unknown;
    try {
      body = await res.json();
    } catch {
      return { ok: false, motivo: "rede", detalhe: `HTTP ${res.status} without JSON` };
    }
    return lerRespostaDoGoogle(body);
  } catch (err) {
    return { ok: false, motivo: "rede", detalhe: err instanceof Error ? err.name : "erro" };
  }
}
