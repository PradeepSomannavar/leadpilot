import { readFileSync } from "node:fs";
import { join } from "node:path";

import { beforeEach, describe, expect, it, vi } from "vitest";

let credentialOfOrg = "sk_chave-da-organizacao";

vi.mock("@/lib/webhooks/secrets", () => ({
  decryptWebhookSecret: vi.fn(async () => credentialOfOrg),
  encryptWebhookSecret: vi.fn(async () => "cifrado"),
}));


vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => {
    throw new Error("sem banco no teste");
  },
}));

import { configureCredential, createSearch, synchronizeSearch } from "@/lib/prospecting/store";
import { ProspectingError } from "@/lib/prospecting/provider";
import { organizationProvider } from "@/lib/prospecting/provider-dispatcher";
import { scavioItem, scavioProvider } from "@/lib/prospecting/provider-scavio";
import { normalizeProspect, searchSchema } from "@/lib/prospecting/schema";

const ORG_SCAVIO = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const ORG_WITHOUT_CHOICE = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const CHOICE = { prospecting: { provider: "scavio" } };
const SEARCH_URL = "https://api.scavio.dev/api/v2/google/maps/search";


const PAGE_REAL = JSON.parse(
  readFileSync(join(process.cwd(), "tests/fixtures/scavio/maps-search-pagina.json"), "utf8"),
) as { local_results: Record<string, unknown>[] };

const SEARCH = searchSchema.parse({
  name: "clínicas de Campinas",
  niche: "clínicas odontológicas",
  location: "Campinas, SP",
  limit: 3,
  budget_usd: 1,
  enrich: false,
});


function page(howMany: number, since = 0) {
  const template = PAGE_REAL.local_results[0]!;
  return {
    local_results: Array.from({ length: howMany }, (_, i) => ({
      ...template,
      position: i + 1,
      title: `${String(template.title)} ${since + i}`,
      place_id: `ChIJ-lugar-${since + i}`,
    })),
  };
}

function answer(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status });
}

interface Campaign {
  id: string;
  organization_id: string;
  name: string;
  search: typeof SEARCH;
  config: unknown;
  status: string;
  search_status: string;
  run_id: string | null;
  dataset_id: string | null;
  next_send_at: Date;
  created_at: Date;
  error: string | null;
}


function fakeDb(byOrg: Record<string, Record<string, unknown> | null>) {
  const log: { sql: string; params?: unknown[] }[] = [];
  const query = vi.fn(async (sql: string, params: unknown[] = []) => {
    log.push({ sql, params });
    if (sql.includes("pg_try_advisory_lock")) return { rows: [{ locked: true }] };
    if (sql.includes("pg_advisory_unlock")) return { rows: [{ locked: true }] };
    if (sql.includes("select settings from organizations")) {
      const settings = byOrg[String(params[0])] ?? null;
      return { rows: settings ? [{ settings }] : [{}] };
    }
    if (sql.includes("credential_encrypted from prospecting_settings"))
      return { rows: [{ credential_encrypted: Buffer.from("ab", "hex") }] };
    if (sql.startsWith("insert into prospecting_campaigns")) {
      const campaign: Campaign = {
        id: "11111111-1111-4111-8111-111111111111",
        organization_id: String(params[0]),
        name: String(params[2]),
        search: params[3] as typeof SEARCH,
        config: null,
        status: "draft",
        search_status: "starting",
        run_id: null,
        dataset_id: null,
        next_send_at: new Date("2026-10-31T12:00:00Z"),
        created_at: new Date("2026-10-31T12:00:00Z"),
        error: null,
      };
      return { rows: [campaign] };
    }
    return { rows: [] };
  });
  const client = { query, release: () => undefined };
  return { query, log, client, pool: { query, connect: async () => client } };
}


function observeRun(db: ReturnType<typeof fakeDb>) {
  const original = db.query.getMockImplementation()!;
  const recorded: Record<string, unknown> = {};
  db.query.mockImplementation(async (sql: string, params: unknown[] = []) => {
    const r = await original(sql, params);
    if (sql.includes("set run_id=$3"))
      Object.assign(recorded, {
        run_id: params[2],
        dataset_id: params[3],
        search_status: "running",
      });
    if (sql.includes("search_status='unknown'"))
      Object.assign(recorded, { search_status: "unknown", error: params[2] });
    if (sql.startsWith("select * from prospecting_campaigns") && !sql.includes("request_id"))
      return { rows: [{ id: params[1], ...recorded }] };
    return r;
  });
}


async function campaignStarted(search = SEARCH): Promise<Campaign> {
  const { id } = await scavioProvider.startSearch("", search);
  return {
    id: "22222222-2222-4222-8222-222222222222",
    organization_id: ORG_SCAVIO,
    name: search.name,
    search: search,
    config: null,
    status: "draft",
    search_status: "running",
    run_id: id,
    dataset_id: id,
    next_send_at: new Date("2026-10-31T12:00:00Z"),
    created_at: new Date("2026-10-31T12:00:00Z"),
    error: null,
  };
}

let fetch: ReturnType<typeof vi.fn>;
const corpos = () =>
  fetch.mock.calls
    .filter((c) => String(c[0]) === SEARCH_URL)
    .map((c) => JSON.parse(String((c[1] as RequestInit).body)));
const inserted = (db: ReturnType<typeof fakeDb>) =>
  db.log.filter((q) => q.sql.startsWith("insert into prospecting_candidates"));

beforeEach(() => {
  vi.clearAllMocks();
  vi.unstubAllEnvs();
  credentialOfOrg = "sk_chave-da-organizacao";
  fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
});

describe("#1758 scavio provider (Google Maps via Scavio API)", () => {
  it("organization with provider 'scavio' starts the search without a network and without touching Apify", async () => {
    const db = fakeDb({ [ORG_SCAVIO]: CHOICE });
    observeRun(db);

    const campaign = await createSearch(
      db.pool as never,
      {} as never,
      ORG_SCAVIO,
      "77777777-7777-4777-8777-777777777777",
      SEARCH,
    );

    expect(fetch).not.toHaveBeenCalled();
    expect(String(campaign.run_id)).toMatch(/^scavio:/);
    expect(campaign.dataset_id).toBe(campaign.run_id);
    expect(campaign.search_status).toBe("running");
  });

  it("synchronizeSearch searches Scavio with the organization key, and real places become candidates", async () => {
    const db = fakeDb({ [ORG_SCAVIO]: CHOICE });
    fetch.mockResolvedValue(answer(PAGE_REAL));

    await synchronizeSearch(db.client as never, {} as never, (await campaignStarted()) as never);

    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe(SEARCH_URL);
    expect((init as RequestInit).method).toBe("POST");
    expect((init as RequestInit).headers).toMatchObject({
      Authorization: "Bearer sk_chave-da-organizacao",
    });

    expect(corpos()).toEqual([
      { query: "clínicas odontológicas in Campinas, SP", hl: "en", start: 0 },
    ]);

    const candidates = inserted(db);
    expect(candidates).toHaveLength(3);
    const first = candidates[0]!.params![4] as Record<string, unknown>;
    expect(first).toMatchObject({
      key: "ChIJ_fJkU-bJyJQRkyriqOD0XIA",
      name: "Clínica Odontológica | Rede Odonto Campinas",
      phone: "+551932031404",
      website: "https://www.redeodonto.com.br/rede-odonto-campinas",
      category: "Clínica odontológica",
      rating: 4.8,
      reviews: 882,
      maps_url: "https://maps.google.com/?cid=9249536980455402131",
    });
    const closing = db.log.find((q) => q.sql.includes("search_status='succeeded'"));
    expect(closing).toBeDefined();

    expect(closing!.params![3]).toBeNull();
  });

  it("page every 20 until the limit and stops on the short page", async () => {
    const db = fakeDb({ [ORG_SCAVIO]: CHOICE });
    const search = { ...SEARCH, limit: 100 };
    fetch
      .mockResolvedValueOnce(answer(page(20, 0)))
      .mockResolvedValueOnce(answer(page(20, 20)))
      .mockResolvedValueOnce(answer(page(7, 40)));

    await synchronizeSearch(
      db.client as never,
      {} as never,
      (await campaignStarted(search)) as never,
    );

    expect(corpos().map((c) => c.start)).toEqual([0, 20, 40]);
    expect(inserted(db)).toHaveLength(47);
  });

  it("does not require a page beyond the limit, and a repeated place between pages is entered only once", async () => {
    const provider = scavioProvider;
    const { id } = await provider.startSearch("", { ...SEARCH, limit: 25 });

    fetch
      .mockResolvedValueOnce(answer(page(20, 0)))
      .mockResolvedValueOnce(answer(page(20, 15)));

    const items = await provider.readResults("sk_x", id, 25);

    expect(corpos().map((c) => c.start)).toEqual([0, 20]);
    const ids = items.map((i) => i.placeId);
    expect(new Set(ids).size).toBe(ids.length);
    expect(items).toHaveLength(25);
    expect(ids.at(-1)).toBe("ChIJ-lugar-24");
  });


  it("FIRST page failure is ProspectingError; on the next page you will see what has already come", async () => {
    const { id } = await scavioProvider.startSearch("", { ...SEARCH, limit: 60 });

    fetch.mockResolvedValueOnce(answer({ error: "Insufficient credits" }, 402));
    const failure = await scavioProvider.readResults("sk_x", id, 60).catch((e: unknown) => e);
    expect(failure).toBeInstanceOf(ProspectingError);
    expect((failure as ProspectingError).status).toBe(502);
    expect((failure as ProspectingError).escopo).toBe("campanha");
    expect((failure as Error).message).toContain("Insufficient balance");

    fetch.mockReset();
    fetch
      .mockResolvedValueOnce(answer(page(20, 0)))
      .mockRejectedValueOnce(new Error("ECONNRESET"));
    const parcial = await scavioProvider.readResults("sk_x", id, 60);
    expect(parcial).toHaveLength(20);
  });

  it("the credential rule is GET /api/v1/usage, and refused key is not recorded", async () => {
    const db = fakeDb({ [ORG_SCAVIO]: CHOICE });
    fetch.mockResolvedValue(answer({ plan: "free", credit_balance: 50 }));

    await configureCredential(db.pool as never, {} as never, ORG_SCAVIO, "sk_chave-nova-valida");

    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch.mock.calls[0]![0]).toBe("https://api.scavio.dev/api/v1/usage");
    expect((fetch.mock.calls[0]![1] as RequestInit).method).toBe("GET");
    expect(
      db.log.some((q) =>
        q.sql.includes("prospecting_settings(organization_id,credential_encrypted)"),
      ),
    ).toBe(true);

    vi.clearAllMocks();
    const dbBad = fakeDb({ [ORG_SCAVIO]: CHOICE });
    fetch.mockResolvedValue(answer({ error: "Unauthorized" }, 401));
    const failure = await configureCredential(
      dbBad.pool as never,
      {} as never,
      ORG_SCAVIO,
      "sk_chave-revogada",
    ).catch((e: unknown) => e);
    expect(failure).toBeInstanceOf(ProspectingError);
    expect((failure as Error).message).toBe("Invalid search key.");
    expect(dbBad.log.some((q) => q.sql.includes("prospecting_settings(organization_id"))).toBe(
      false,
    );
  });

  it("key from ANOTHER provider is refused before network, configure and search", async () => {
    const db = fakeDb({ [ORG_SCAVIO]: CHOICE });
    const inConfigure = await configureCredential(
      db.pool as never,
      {} as never,
      ORG_SCAVIO,
      "apify_api_chave-antiga",
    ).catch((e: unknown) => e);
    expect(inConfigure).toBeInstanceOf(ProspectingError);
    expect((inConfigure as Error).message).toContain("The saved key isn't a Scavio key.");


    credentialOfOrg = "apify_api_chave-antiga";
    const inSearch = await synchronizeSearch(
      db.client as never,
      {} as never,
      (await campaignStarted()) as never,
    ).catch((e: unknown) => e);
    expect(inSearch).toBeInstanceOf(ProspectingError);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("a run that is not from Scavio (switched provider in the middle of the search) fails closed, no network", async () => {
    const db = fakeDb({ [ORG_SCAVIO]: CHOICE });
    const campaign = { ...(await campaignStarted()), run_id: "run-apify", dataset_id: "ds-apify" };

    const failure = await synchronizeSearch(db.client as never, {} as never, campaign as never).catch(
      (e: unknown) => e,
    );

    expect(failure).toBeInstanceOf(ProspectingError);
    expect((failure as Error).message).toContain("This search wasn't started by Scavio.");
    expect(fetch).not.toHaveBeenCalled();
    expect(inserted(db)).toHaveLength(0);
  });

  it("organization without choice continues at Apify, with users/me, even with another at Scavio", async () => {
    const db = fakeDb({ [ORG_SCAVIO]: CHOICE, [ORG_WITHOUT_CHOICE]: null });
    observeRun(db);
    credentialOfOrg = "chave-apify";
    fetch.mockResolvedValue(
      answer({ data: { id: "run-apify", status: "RUNNING", defaultDatasetId: "ds" } }),
    );

    await configureCredential(db.pool as never, {} as never, ORG_WITHOUT_CHOICE, "chave-apify");
    expect(fetch.mock.calls[0]![0]).toBe("https://api.apify.com/v2/users/me");

    await createSearch(
      db.pool as never,
      {} as never,
      ORG_WITHOUT_CHOICE,
      "88888888-8888-4888-8888-888888888888",
      SEARCH,
    );
    expect(String(fetch.mock.calls.at(-1)![0])).toContain("https://api.apify.com/v2/acts/");
    expect(fetch.mock.calls.every((c) => !String(c[0]).includes("scavio"))).toBe(true);
  });

  it("is available in production (not environment provider, like 'test')", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const db = fakeDb({ [ORG_SCAVIO]: CHOICE });
    const provider = await organizationProvider(db.pool as never, ORG_SCAVIO);
    expect(provider).toBe(scavioProvider);
  });

  it("a closed place does not become a candidate; open place without website becomes", () => {
    const real = PAGE_REAL.local_results[0]!;
    expect(
      normalizeProspect(scavioItem({ ...real, open_state: "Fechado permanentemente" })),
    ).toBeNull();
    expect(
      normalizeProspect(scavioItem({ ...real, open_state: "Temporarily closed" })),
    ).toBeNull();

    const withoutSite = { ...real };
    delete withoutSite.website;
    const candidate = normalizeProspect(scavioItem(withoutSite));
    expect(candidate?.website).toBeNull();
    expect(candidate?.phone).toBe("+551932031404");
  });
});
