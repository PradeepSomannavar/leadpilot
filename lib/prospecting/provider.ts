import { z } from "zod";
import type { SearchInput } from "./schema";
import type { Idioma } from "@/lib/i18n/idiomas";

export type EscopoDaFalha = "campanha" | "candidato";

export class ProspectingError extends Error {
  constructor(
    message: string,
    public status = 422,
    public escopo: EscopoDaFalha = "campanha",
    public codigo?: string,
    public detalhes?: Record<string, unknown>,
  ) {
    super(message);
  }
}
export class CanalReconectandoError extends ProspectingError {
  constructor(
    message: string,
    public retomarEmMs = 60_000,
  ) {
    super(message, 409);
    this.name = "CanalReconectandoError";
  }
}

const runSchema = z.object({
  data: z.object({
    id: z.string(),
    status: z.string(),
    defaultDatasetId: z.string().optional(),
    usageTotalUsd: z.number().optional(),
  }),
});
const ACTOR = "compass~crawler-google-places";
/** Provider adapter: same Actor and normalization contract as the existing Maps workflows. */
export async function providerRequest(key: string, path: string, body?: unknown): Promise<unknown> {
  let response: Response;
  try {
    response = await fetch(`https://api.apify.com/v2/${path}`, {
      method: body === undefined ? "GET" : "POST",
      redirect: "error",
      cache: "no-store",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(25000),
    });
  } catch {
    throw new ProspectingError(
      "The provider didn't confirm the operation. Check the history before repeating a search.",
      502,
    );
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
  return response.json();
}
export interface OpcoesDaBusca {
  idioma?: Idioma;
}
export async function startSearch(key: string, input: SearchInput, options: OpcoesDaBusca = {}) {
  const languageLocal = options.idioma ?? "pt-BR";
  // No retries on POST: an ambiguous timeout must never start another paid run.
  return runSchema.parse(
    await providerRequest(
      key,
      `acts/${ACTOR}/runs?maxItems=${input.limit}&maxTotalChargeUsd=${input.budget_usd}&timeout=300`,
      {
        searchStringsArray: [input.niche],
        locationQuery: input.location,
        maxCrawledPlacesPerSearch: input.limit,
        language: languageLocal,
        ...(languageLocal === "pt-BR" ? { countryCode: "br" } : {}),
        skipClosedPlaces: true,
        scrapeContacts: input.enrich,
        maxReviews: 0,
        maxImages: 0,
        maximumLeadsEnrichmentRecords: 0,
      },
    ),
  ).data;
}
export async function readSearch(key: string, id: string) {
  return runSchema.parse(await providerRequest(key, `actor-runs/${encodeURIComponent(id)}`)).data;
}
export async function readResults(key: string, dataset: string, limit: number) {
  return z
    .array(z.record(z.string(), z.unknown()))
    .max(100)
    .parse(
      await providerRequest(
        key,
        `datasets/${encodeURIComponent(dataset)}/items?clean=true&limit=${limit}`,
      ),
    );
}
