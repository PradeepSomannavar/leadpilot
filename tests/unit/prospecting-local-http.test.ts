import { beforeEach, describe, expect, it, vi } from "vitest";




const ENGINE = "https://93.184.216.34:8080";

let credentialOfOrg: string | ((org: string) => string) = "https://url-da-organizacao.test:1234";

vi.mock("@/lib/webhooks/secrets", () => ({
  decryptWebhookSecret: vi.fn(async () => credentialOfOrg),
  encryptWebhookSecret: vi.fn(async () => "cifrado"),
}));


vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => {
    throw new Error("sem banco no teste");
  },
}));

import {
  configureCredential,
  createSearch,
  synchronizeSearch,
} from "@/lib/prospecting/store";
import { ProspectingError } from "@/lib/prospecting/provider";
import { organizationProvider } from "@/lib/prospecting/provider-dispatcher";
import { testProvider } from "@/lib/prospecting/provider-test";
import { searchSchema } from "@/lib/prospecting/schema";
import { forgetInternalDestinations } from "@/lib/automation/internal-destinations-authorized";

const ORG_LOCAL = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const ORG_WITHOUT_CHOICE = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

const SEARCH = searchSchema.parse({
  name: "clínicas de SP",
  niche: "clínicas odontológicas",
  location: "São Paulo",
  limit: 3,
  budget_usd: 1,
  enrich: false,
});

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


function itemsDoEngine(howMany: number): Record<string, unknown>[] {
  return Array.from({ length: howMany }, (_, i) => ({
    title: `Clínica ${i + 1}`,
    placeId: `place-${i + 1}`,
    phone: `(11) 9999${i}-${String(1000 + i).slice(-4)}`,
    categoryName: "Clínica odontológica",
    address: `São Paulo, ${i + 1}`,
    url: `https://exemplo.test/${i + 1}`,
    website: `https://exemplo.test/${i + 1}`,
    totalScore: 4.2,
    reviewsCount: i,
    permanentlyClosed: false,
  }));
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
    if (sql.includes("prospecting_settings(organization_id,credential_encrypted)"))
      return { rows: [] };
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
        next_send_at: new Date("2026-10-03T12:00:00Z"),
        created_at: new Date("2026-10-03T12:00:00Z"),
        error: null,
      };
      return { rows: [campaign] };
    }
    if (sql.startsWith("select * from prospecting_campaigns")) return { rows: [] };
    if (sql.includes("set run_id=$3")) return { rows: [] };
    if (sql.includes("search_status='unknown'")) return { rows: [] };
    if (sql.includes("search_status='failed'")) return { rows: [] };
    return { rows: [] };
  });
  const client = { query, release: () => undefined };
  return { query, log, client, pool: { query, connect: async () => client } };
}


function observeRun(pool: ReturnType<typeof fakeDb>) {
  const original = pool.query.getMockImplementation()!;
  const recorded: Record<string, Record<string, unknown>> = {};
  pool.query.mockImplementation(async (sql: string, params: unknown[] = []) => {
    const r = await original(sql, params);
    const org = String(params[0]);
    if (sql.includes("set run_id=$3"))
      recorded[org] = {
        ...(recorded[org] ?? {}),
        run_id: params[2],
        dataset_id: params[3],
        search_status: "running",
      };
    if (sql.includes("search_status='unknown'"))
      recorded[org] = { ...(recorded[org] ?? {}), search_status: "unknown", error: params[2] };
    if (sql.startsWith("select * from prospecting_campaigns") && !sql.includes("request_id")) {
      const g = recorded[org];
      if (g) return { rows: [{ id: params[1], ...(r.rows[0] ?? {}), ...g }] };
    }
    return r;
  });
  return recorded;
}

let fetch: ReturnType<typeof vi.fn>;


function engine(options: {
  health?: () => Response;
  scrape?: () => Response;
  job?: (id: string) => Response;
}): string[] {
  const urls: string[] = [];
  fetch.mockImplementation(async (url: string) => {
    urls.push(url);
    if (url.includes("/api/v1/health"))
      return options.health?.() ?? new Response(JSON.stringify({ status: "ok" }), { status: 200 });
    if (url.includes("/api/v1/scrape"))
      return (
        options.scrape?.() ??
        new Response(JSON.stringify({ job_id: "job-1", status: "pending" }), { status: 202 })
      );
    if (url.includes("/api/v1/jobs/")) {
      const id = url.split("/api/v1/jobs/")[1]!.split("?")[0]!;
      return (
        options.job?.(id) ??
        new Response(
          JSON.stringify({
            job_id: id,
            status: "completed",
            keyword: "clínicas odontológicas",
            results: itemsDoEngine(SEARCH.limit),
            result_count: SEARCH.limit,
            error: "",
          }),
          { status: 200 },
        )
      );
    }
    throw new Error(`a URL não é do engine: ${url}`);
  });
  return urls;
}


function campaignDoEngine(org: string, runId = "job-1"): Campaign {
  return {
    id: "22222222-2222-4222-8222-222222222222",
    organization_id: org,
    name: SEARCH.name,
    search: SEARCH,
    config: null,
    status: "draft",
    search_status: "running",
    run_id: runId,
    dataset_id: runId,
    next_send_at: new Date("2026-10-03T12:00:00Z"),
    created_at: new Date("2026-10-03T12:00:00Z"),
    error: null,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.unstubAllEnvs();

  vi.stubEnv("PROSPECTING_LOCAL_HTTP_URL", ENGINE);

  credentialOfOrg = "https://url-da-organizacao.test:1234";

  forgetInternalDestinations();
  fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
});

describe("#2942 provedor local-http (engine de scraping self-hosted)", () => {
  it("organization with 'local-http' provider is served by the engine, at the installation URL, without touching Apify", async () => {
    const db = fakeDb({ [ORG_LOCAL]: { prospecting: { provider: "local-http" } } });
    observeRun(db);
    const urls = engine({});

    const campaign = await createSearch(
      db.pool as never,
      {} as never,
      ORG_LOCAL,
      "77777777-7777-4777-8777-777777777777",
      SEARCH,
    );


    expect(urls.every((u) => u.startsWith(ENGINE))).toBe(true);
    expect(urls.some((u) => u.includes("api.apify.com"))).toBe(false);
    expect(urls.filter((u) => u.endsWith("/api/v1/scrape"))).toHaveLength(1);

    const body = JSON.parse(String(fetch.mock.calls[0]![1]!.body));
    expect(body.keyword).toContain(SEARCH.niche);
    expect(body.keyword).toContain(SEARCH.location);

    expect(campaign.run_id).toBe("job-1");
    expect(campaign.search_status).toBe("running");
  });

  it("the engine URL comes from INSTALLATION: the URL provided by the organization is ignored", async () => {
    const db = fakeDb({ [ORG_LOCAL]: { prospecting: { provider: "local-http" } } });
    observeRun(db);
    const urls = engine({});


    const urlArbitraria = "http://10.9.9.9:9999";
    credentialOfOrg = urlArbitraria;

    await createSearch(
      db.pool as never,
      {} as never,
      ORG_LOCAL,
      "aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa",
      SEARCH,
    );


    expect(urls.length).toBeGreaterThan(0);
    expect(urls.every((u) => u.startsWith(ENGINE))).toBe(true);
    expect(urls.some((u) => u.includes("10.9.9.9"))).toBe(false);
    expect(urls.some((u) => u.includes("url-da-organizacao"))).toBe(false);
  });

  it("UNAuthorized internal network destination is REFUSE CLOSED — engine is not reached", async () => {


    vi.stubEnv("PROSPECTING_LOCAL_HTTP_URL", "http://10.1.2.7:8080");
    const db = fakeDb({ [ORG_LOCAL]: { prospecting: { provider: "local-http" } } });
    observeRun(db);
    const urls = engine({});

    const provider = await organizationProvider(db.pool as never, ORG_LOCAL);
    const refusal = await provider.startSearch("", SEARCH).catch((e: unknown) => e);

    expect(refusal).toBeInstanceOf(ProspectingError);
    expect((refusal as ProspectingError).status).toBe(422);
    expect((refusal as Error).message).toContain("private_host");

    expect(urls).toEqual([]);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("internal destination COVERED by the installation list reaches the engine (use case from #2942)", async () => {
    vi.stubEnv("PROSPECTING_LOCAL_HTTP_URL", "http://10.1.2.7:8080");

    globalThis.__ultimosDestinosInternosConhecidos = ["10.1.2.7"];
    const db = fakeDb({ [ORG_LOCAL]: { prospecting: { provider: "local-http" } } });
    observeRun(db);
    const urls = engine({});

    await createSearch(
      db.pool as never,
      {} as never,
      ORG_LOCAL,
      "bbbbbbbb-1111-4111-8111-bbbbbbbbbbbb",
      SEARCH,
    );

    expect(urls.every((u) => u.startsWith("http://10.1.2.7:8080"))).toBe(true);
    expect(urls.some((u) => u.endsWith("/api/v1/scrape"))).toBe(true);
  });

  it("the credential rule is the health check of the installation engine, and NOTHING is recorded", async () => {
    const db = fakeDb({ [ORG_LOCAL]: { prospecting: { provider: "local-http" } } });
    const urls = engine({});


    await configureCredential(db.pool as never, {} as never, ORG_LOCAL, "https://isca.test");

    expect(urls).toEqual([`${ENGINE}/api/v1/health`]);

    expect(
      db.log.some((q) =>
        q.sql.includes("prospecting_settings(organization_id,credential_encrypted)"),
      ),
    ).toBe(false);


    vi.clearAllMocks();
    const dbBad = fakeDb({ [ORG_LOCAL]: { prospecting: { provider: "local-http" } } });
    engine({ health: () => new Response("unavailable", { status: 503 }) });

    const failure = await configureCredential(
      dbBad.pool as never,
      {} as never,
      ORG_LOCAL,
      "https://isca.test",
    ).catch((e: unknown) => e);
    expect(failure).toBeInstanceOf(ProspectingError);
    expect(dbBad.log.some((q) => q.sql.includes("prospecting_settings(organization_id"))).toBe(
      false,
    );
  });

  it("organization without any choice remains at Apify, with the same users/me validation", async () => {
    const db = fakeDb({ [ORG_WITHOUT_CHOICE]: null });
    observeRun(db);

    credentialOfOrg = "chave-apify";
    fetch.mockResolvedValue(
      new Response(JSON.stringify({ data: { id: "run-apify", status: "RUNNING" } })),
    );

    await configureCredential(db.pool as never, {} as never, ORG_WITHOUT_CHOICE, "chave-apify");
    expect(fetch.mock.calls[0]![0]).toBe("https://api.apify.com/v2/users/me");

    expect(
      db.log.some((q) => q.sql.includes("prospecting_settings(organization_id,credential_encrypted)")),
    ).toBe(true);

    await createSearch(
      db.pool as never,
      {} as never,
      ORG_WITHOUT_CHOICE,
      "88888888-8888-4888-8888-888888888888",
      SEARCH,
    );
    const [url, init] = fetch.mock.calls.at(-1)!;
    expect(String(url)).toContain("https://api.apify.com/v2/acts/");
    expect((init as RequestInit).headers).toMatchObject({ Authorization: "Bearer chave-apify" });
  });

  it("under NODE_ENV=production the http-local remains available, unlike the 'test' provider", async () => {
    vi.stubEnv("NODE_ENV", "production");

    const db = fakeDb({
      [ORG_LOCAL]: { prospecting: { provider: "local-http" } },
      [ORG_WITHOUT_CHOICE]: { prospecting: { provider: "teste" } },
    });
    observeRun(db);
    engine({});

    const campaign = await createSearch(
      db.pool as never,
      {} as never,
      ORG_LOCAL,
      "55555555-5555-4555-8555-555555555555",
      SEARCH,
    );
    expect(campaign.run_id).toBe("job-1");

    const failure = await createSearch(
      db.pool as never,
      {} as never,
      ORG_WITHOUT_CHOICE,
      "66666666-6666-4666-8666-666666666666",
      SEARCH,
    ).catch((e: unknown) => e);
    expect(failure).toBeInstanceOf(ProspectingError);
    expect((failure as Error).message).toContain("Unknown search provider in this organization:");
  });

  it("synchronizeSearch reads the search and results from the engine, and the items become candidates", async () => {
    const db = fakeDb({ [ORG_LOCAL]: { prospecting: { provider: "local-http" } } });
    const urls = engine({});

    await synchronizeSearch(db.client as never, {} as never, campaignDoEngine(ORG_LOCAL) as never);

    expect(urls.some((u) => u.includes("api.apify.com"))).toBe(false);
    expect(urls).toContain(`${ENGINE}/api/v1/jobs/job-1`);
    const candidates = db.log.filter((q) => q.sql.startsWith("insert into prospecting_candidates"));
    expect(candidates).toHaveLength(SEARCH.limit);
    expect(db.log.some((q) => q.sql.includes("search_status='succeeded'"))).toBe(true);
  });

  it("FAILED terminal state of the engine becomes search_status='failed'", async () => {
    const db = fakeDb({ [ORG_LOCAL]: { prospecting: { provider: "local-http" } } });
    engine({
      job: (id) =>
        new Response(JSON.stringify({ job_id: id, status: "failed", results: [] }), {
          status: 200,
        }),
    });

    await synchronizeSearch(db.client as never, {} as never, campaignDoEngine(ORG_LOCAL) as never);

    const closing = db.log.find((q) => q.sql.includes("search_status='failed'"));
    expect(closing).toBeDefined();
    expect(String(closing!.params?.[2])).toContain("FAILED");

    expect(db.log.some((q) => q.sql.startsWith("insert into prospecting_candidates"))).toBe(false);
    expect(db.log.some((q) => q.sql.includes("search_status='succeeded'"))).toBe(false);
  });

  it("'cancelled' state is also FAILED terminal", async () => {
    const db = fakeDb({ [ORG_LOCAL]: { prospecting: { provider: "local-http" } } });
    engine({
      job: (id) =>
        new Response(JSON.stringify({ job_id: id, status: "cancelled", results: [] }), {
          status: 200,
        }),
    });

    await synchronizeSearch(db.client as never, {} as never, campaignDoEngine(ORG_LOCAL) as never);

    const closing = db.log.find((q) => q.sql.includes("search_status='failed'"));
    expect(closing).toBeDefined();
    expect(String(closing!.params?.[2])).toContain("FAILED");
  });

  it("engine down and invalid URL fails CLOSED as ProspectingError", async () => {
    const db = fakeDb({ [ORG_LOCAL]: { prospecting: { provider: "local-http" } } });
    observeRun(db);


    fetch.mockRejectedValue(new Error("ECONNREFUSED"));
    const provider = await organizationProvider(db.pool as never, ORG_LOCAL);
    const outDoAr = await provider.startSearch("", SEARCH).catch((e: unknown) => e);
    expect(outDoAr).toBeInstanceOf(ProspectingError);
    expect((outDoAr as ProspectingError).status).toBe(502);
    expect((outDoAr as ProspectingError).escopo).toBe("campanha");



    const campaign = await createSearch(
      db.pool as never,
      {} as never,
      ORG_LOCAL,
      "99999999-9999-4999-8999-999999999999",
      SEARCH,
    );
    expect(campaign.search_status).toBe("unknown");
    expect(String(campaign.error)).toContain("didn't respond");
    expect(fetch.mock.calls.every((c) => !String(c[0]).includes("api.apify.com"))).toBe(true);


    vi.clearAllMocks();
    const dbBad = fakeDb({ [ORG_LOCAL]: { prospecting: { provider: "local-http" } } });
    vi.stubEnv("PROSPECTING_LOCAL_HTTP_URL", "localhost:8080");
    fetch.mockRejectedValue(new Error("a rede não deve ser usada"));

    const providerBad = await organizationProvider(dbBad.pool as never, ORG_LOCAL);
    const urlInvalidates = await providerBad.startSearch("", SEARCH).catch((e: unknown) => e);
    expect(urlInvalidates).toBeInstanceOf(ProspectingError);
    expect((urlInvalidates as ProspectingError).status).toBe(422);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("the test provider remains OUT of production and the 3-method contract does not change", () => {
    expect(Object.keys(testProvider).sort()).toEqual([
      "readResults",
      "readSearch",
      "startSearch",
    ]);
  });
});
