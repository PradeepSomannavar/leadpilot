import { IDIOMA_PADRAO, IDIOMAS, type Idioma } from "@/lib/i18n/idiomas";
import { logger } from "@/lib/logger";

import { ProspectingError, type OpcoesDaBusca } from "./provider";
import type { DadosDaExecucao, ProvedorDeBusca } from "./provedor";
import type { SearchInput } from "./schema";

const BASE = "https://api.scavio.dev";
const TIMEOUT_MS = 25_000;
export const POR_PAGINA = 20;
const BRAND = "scavio:";

const CONECTIVO: Record<Idioma, string> = {
  en: "in",
};

interface SearchEncoded {
  niche: string;
  location: string;
  limit: number;
  idioma?: Idioma;
}

function codificar(input: SearchInput, language: Idioma): string {
  const load: SearchEncoded = {
    niche: input.niche,
    location: input.location,
    limit: input.limit,
    idioma: language,
  };
  return BRAND + Buffer.from(JSON.stringify(load), "utf8").toString("base64url");
}

function decode(id: string): SearchEncoded {
  if (id.startsWith(BRAND)) {
    try {
      const loadLocal = JSON.parse(Buffer.from(id.slice(BRAND.length), "base64url").toString("utf8"));
      if (
        typeof loadLocal?.niche === "string" &&
        typeof loadLocal?.location === "string" &&
        typeof loadLocal?.limit === "number" &&
        (loadLocal.idioma === undefined || IDIOMAS.includes(loadLocal.idioma))
      )
        return loadLocal as SearchEncoded;
    } catch {
// Fall through to the error below: a malformed id is the same case as an unknown id.
    }
  }
  throw new ProspectingError(
    "This search wasn't started by Scavio. If the organization's provider changed, start a new search.",
  );
}

function checkFormat(key: string): string {
  const clean = key.trim();
  if (!clean.startsWith("sk_"))
    throw new ProspectingError(
      "The saved key isn't a Scavio key. Save the Scavio key on the prospecting screen.",
    );
  return clean;
}

async function request(keyLocal: string, path: string, bodyLocal?: unknown): Promise<unknown> {
  const authorized = checkFormat(keyLocal);
  let response: Response;
  try {
    response = await fetch(`${BASE}${path}`, {
      method: bodyLocal === undefined ? "GET" : "POST",
      redirect: "error",
      cache: "no-store",
      headers: { Authorization: `Bearer ${authorized}`, "Content-Type": "application/json" },
      body: bodyLocal === undefined ? undefined : JSON.stringify(bodyLocal),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    throw new ProspectingError("Scavio didn't respond. The next round will try again.", 502);
  }
  if (!response.ok)
    throw new ProspectingError(
      response.status === 401
        ? "Invalid search key."
        : response.status === 402
          ? "Insufficient balance or usage limit at the search provider."
          : `Search unavailable (HTTP ${response.status}).`,
      502,
    );
  try {
    return await response.json();
  } catch {
    throw new ProspectingError("Scavio responded with an unreadable body.", 502);
  }
}

function closed(state: unknown, defaultLocal: RegExp): boolean {
  return typeof state === "string" && defaultLocal.test(state);
}

export function itemDaScavio(place: Record<string, unknown>): Record<string, unknown> {
  const placeId = typeof place.place_id === "string" ? place.place_id : undefined;
  const cid =
    typeof place.data_cid === "string" && /^\d+$/.test(place.data_cid) ? place.data_cid : null;
  return {
    title: place.title,
    placeId,
    phone: place.phone,
    categoryName: place.type,
    address: place.address,
    url: cid ? `https://maps.google.com/?cid=${cid}` : undefined,
    website: place.website,
    totalScore: place.rating,
    reviewsCount: place.reviews,
    permanentlyClosed: closed(place.open_state, /permanent/i),
    temporarilyClosed: closed(place.open_state, /tempor/i),
  };
}

function placesOfPage(bodyLocal2: unknown): Record<string, unknown>[] {
  const list = (bodyLocal2 as { local_results?: unknown } | null)?.local_results;
  return Array.isArray(list)
    ? list.filter((l): l is Record<string, unknown> => !!l && typeof l === "object")
    : [];
}

async function search(keyLocal2: string, loadLocal2: SearchEncoded): Promise<Record<string, unknown>[]> {
  const languageLocal = loadLocal2.idioma ?? IDIOMA_PADRAO;
  const query = `${loadLocal2.niche} ${CONECTIVO[languageLocal]} ${loadLocal2.location}`;
  const seenItems = new Set<string>();
  const items: Record<string, unknown>[] = [];
  for (let start = 0; items.length < loadLocal2.limit; start += POR_PAGINA) {
    let bodyLocal3: unknown;
    try {
      bodyLocal3 = await request(keyLocal2, "/api/v2/google/maps/search", { query, hl: languageLocal, start });
    } catch (error) {
      if (start === 0) throw error;
      logger.warn("[prospecting] página da Scavio falhou; a busca fica com o que já veio", {
        start,
        encontrados: items.length,
        error: error instanceof Error ? error.message : String(error),
      });
      break;
    }
    const places = placesOfPage(bodyLocal3);
    for (const placeLocal of places) {
      const item = itemDaScavio(placeLocal);
      const keyOfPlace = typeof item.placeId === "string" ? item.placeId : null;
      if (keyOfPlace && seenItems.has(keyOfPlace)) continue;
      if (keyOfPlace) seenItems.add(keyOfPlace);
      items.push(item);
    }
    if (places.length < POR_PAGINA) break;
  }
  return items.slice(0, loadLocal2.limit);
}

export const provedorScavio: ProvedorDeBusca = {
  async startSearch(
    _key,
    input: SearchInput,
    options: OpcoesDaBusca = {},
  ): Promise<DadosDaExecucao> {
    const id = codificar(input, options.idioma ?? IDIOMA_PADRAO);
    return { id, status: "RUNNING", defaultDatasetId: id };
  },
  async readSearch(_keyLocal, id: string): Promise<DadosDaExecucao> {
    decode(id);
    return { id, status: "SUCCEEDED", defaultDatasetId: id };
  },
  async readResults(keyLocal3, dataset: string, limit: number): Promise<Record<string, unknown>[]> {
    const loadLocal3 = decode(dataset);
    return search(keyLocal3, { ...loadLocal3, limit: Math.min(limit, loadLocal3.limit, 100) });
  },
};

/**
 * A régua de credencial: `GET /api/v1/usage`, que confirma a chave sem gastar
 * crédito — a mesma pergunta que a Apify responde em `users/me`.
 */
export async function validarCredencialScavio(keyLocal4: string): Promise<void> {
  await request(keyLocal4, "/api/v1/usage");
}
