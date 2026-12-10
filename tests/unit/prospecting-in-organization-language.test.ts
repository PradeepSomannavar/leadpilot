import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/webhooks/secrets", () => ({
  decryptWebhookSecret: vi.fn(async () => "chave-em-claro"),
  encryptWebhookSecret: vi.fn(async () => "cifrado"),
}));

import { organizationLanguage } from "@/lib/prospecting/language";
import { startSearch } from "@/lib/prospecting/provider";
import { searchSchema } from "@/lib/prospecting/schema";
import { createSearch } from "@/lib/prospecting/store";

const ORG = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const SEARCH = searchSchema.parse({
  name: "concesionarias",
  niche: "venta de vehiculos",
  location: "Montevideo, Uruguay",
  limit: 5,
  budget_usd: 1,
  enrich: true,
});

let fetch: ReturnType<typeof vi.fn>;
beforeEach(() => {
  vi.clearAllMocks();
  fetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({ data: { id: "run", status: "RUNNING" } })));
  vi.stubGlobal("fetch", fetch);
});
const body = () => JSON.parse(String(fetch.mock.calls.at(-1)![1].body)) as Record<string, unknown>;

describe("idiomaDaOrganizacao", () => {
  const db = (locale: string | null | undefined) => ({
    query: vi.fn(async () => ({ rows: locale === undefined ? [] : [{ locale }] })),
  });
  it.each([
    ["es", "en"],
    ["es-MX", "en"],
    ["en", "en"],
    [null, "en"],
    [undefined, "en"],
    ["fr-FR", "en"],
  ])("locale %s → %s", async (locale, expected) => {
    expect(await organizationLanguage(db(locale as string | null | undefined) as never, ORG)).toBe(expected);
  });
});

describe("startSearch", () => {
  it("without an explicit language, the low-level provider keeps its legacy pt-BR default", async () => {
    await startSearch("k", SEARCH);
    expect(body()).toMatchObject({ language: "pt-BR", countryCode: "br" });
  });
});

describe("createSearch brings the organization's language to the search", () => {
  function fakeDb(locale: string | null) {
    const query = vi.fn(async (sql: string, params: unknown[] = []) => {
      if (sql.includes("pg_try_advisory_lock") || sql.includes("pg_advisory_unlock")) return { rows: [{ locked: true }] };
      if (sql.includes("select settings from organizations")) return { rows: [{}] };
      if (sql.startsWith("select locale from organizations")) return { rows: [{ locale }] };
      if (sql.includes("credential_encrypted from prospecting_settings"))
        return { rows: [{ credential_encrypted: Buffer.from("ab", "hex") }] };
      if (sql.startsWith("insert into prospecting_campaigns"))
        return { rows: [{ id: "11111111-1111-4111-8111-111111111111", organization_id: params[0] }] };
      return { rows: [] };
    });
    const client = { query, release: () => undefined };
    return { query, pool: { query, connect: async () => client } };
  }
  it.each([
    ["en", "en", false],
    [null, "en", false],
  ])("locale %s → language %s (country Brazil: %s)", async (locale, language, withCountry) => {
    const db = fakeDb(locale);
    await createSearch(db.pool as never, {} as never, ORG, "77777777-7777-4777-8777-777777777777", SEARCH);
    expect(body().language).toBe(language);
    expect("countryCode" in body()).toBe(withCountry);
  });
});
