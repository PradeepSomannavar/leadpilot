import { ProspectingError } from "./provider";
import type { SearchProvider } from "./provider-dispatcher";
import type { SearchInput } from "./schema";

const BRAND = "teste:";

interface SearchEncoded {
  niche: string;
  location: string;
  limit: number;
}

function codificar(input: SearchInput): string {
  const load: SearchEncoded = {
    niche: input.niche,
    location: input.location,
    limit: input.limit,
  };
  return BRAND + Buffer.from(JSON.stringify(load), "utf8").toString("base64url");
}

function decode(id: string, nature: string): SearchEncoded {
  if (!id.startsWith(BRAND))
    throw new ProspectingError(`Unknown test search: ${nature} isn't from this provider.`);
  try {
    const loadLocal = JSON.parse(Buffer.from(id.slice(BRAND.length), "base64url").toString("utf8"));
    if (
      typeof loadLocal?.niche === "string" &&
      typeof loadLocal?.location === "string" &&
      typeof loadLocal?.limit === "number"
    )
      return loadLocal as SearchEncoded;
  } catch {
// Fall through to the error below: a malformed id is the same case as an unknown id.
  }
  throw new ProspectingError(`Unreadable test search: ${nature} corrupted.`);
}

function items(loadLocal2: SearchEncoded): Record<string, unknown>[] {
  const total = Math.min(loadLocal2.limit, 100);
  return Array.from({ length: total }, (_, i) => ({
    title: `${loadLocal2.niche} ${loadLocal2.location} ${i + 1}`.slice(0, 200),
    placeId: `${loadLocal2.niche}-${loadLocal2.location}-${i + 1}`.slice(0, 200),
    phone: `(11) 9999${String(i % 10)}-${String(1000 + i).slice(-4)}`,
    categoryName: loadLocal2.niche,
    address: `${loadLocal2.location}, ${i + 1}`,
    url: `https://exemplo.test/${i + 1}`,
    website: `https://exemplo.test/${i + 1}`,
    totalScore: 4.5,
    reviewsCount: i,
    permanentlyClosed: false,
  }));
}

export const testProvider: SearchProvider = {
  async startSearch(_key, input) {
    const id = codificar(input);
    return { id, status: "RUNNING", defaultDatasetId: id, usageTotalUsd: 0 };
  },
  async readSearch(_keyLocal, id) {
    return { id, status: "SUCCEEDED", defaultDatasetId: id, usageTotalUsd: 0 };
  },
  async readResults(_keyLocal2, dataset, limit) {
    return items({ ...decode(dataset, "conjunto"), limit }).slice(0, limit);
  },
};
