import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/webhooks/secrets", () => ({
  decryptWebhookSecret: vi.fn(async () => "chave-em-claro"),
  encryptWebhookSecret: vi.fn(async () => "cifrado"),
}));

import { configureCredential, createSearch, synchronizeSearch } from "@/lib/prospecting/store";
import { ProspectingError } from "@/lib/prospecting/provider";
import { provedorDeTeste } from "@/lib/prospecting/provedor-teste";
import { searchSchema } from "@/lib/prospecting/schema";

const ORG = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const ORG_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

const SEARCH = searchSchema.parse({
  name: "clínicas de SP",
  niche: "clínicas odontológicas",
  location: "São Paulo",
  limit: 5,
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
      recorded[org] = { ...(recorded[org] ?? {}), run_id: params[2], dataset_id: params[3], search_status: "running" };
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
beforeEach(() => {
  vi.clearAllMocks();
  vi.unstubAllEnvs();
  fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
});

describe("#1758 prospecting provider chosen by organization", () => {
  it("organization with 'test' settings.prospecting.provider is served by chosen provider, no network", async () => {
    const db = fakeDb({ [ORG]: { prospecting: { provider: "teste" } } });
    observeRun(db);
    fetch.mockRejectedValue(new Error("a rede não deve ser usada"));

    const campaign = await createSearch(
      db.pool as never,
      {} as never,
      ORG,
      "77777777-7777-4777-8777-777777777777",
      SEARCH,
    );

    expect(fetch).not.toHaveBeenCalled();
    expect(campaign.run_id).toMatch(/^test:/);
    expect(campaign.search_status).toBe("running");
  });

  it("the choice of one organization does not leak to another: those who did not choose remain on Apify", async () => {
    const db = fakeDb({ [ORG]: { prospecting: { provider: "teste" } }, [ORG_B]: null });
    observeRun(db);
    fetch.mockResolvedValue(
      new Response(JSON.stringify({ data: { id: "run-apify", status: "RUNNING" } })),
    );

    await createSearch(db.pool as never, {} as never, ORG, "77777777-7777-4777-8777-777777777777", SEARCH);
    const a = fetch.mock.calls.length;

    await createSearch(db.pool as never, {} as never, ORG_B, "88888888-8888-4888-8888-888888888888", SEARCH);
    const [, init] = fetch.mock.calls.at(-1)!;

    expect(a).toBe(0);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch.mock.calls[0]![0]).toContain("https://api.apify.com/v2/acts/");
    expect(init.headers.Authorization).toBe("Bearer chave-em-claro");
  });

  it("without any choice, the credential continues to be validated in Apify users/me", async () => {
    const db = fakeDb({ [ORG_B]: null });
    fetch.mockResolvedValue(new Response(JSON.stringify({ data: { id: "u1" } })));

    await configureCredential(db.pool as never, {} as never, ORG_B, "chave-nova");

    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch.mock.calls[0]![0]).toContain("https://api.apify.com/v2/users/me");

    expect(db.log.some((q) => q.sql.includes("prospecting_settings(organization_id,credential_encrypted)"))).toBe(
      true,
    );
  });

  it("unknown choice and provider failure keep coming out as ProspectingError with scope intact", async () => {
    const db = fakeDb({ [ORG]: { prospecting: { provider: "proveedor-inexistente" } } });

    const failure = await createSearch(
      db.pool as never,
      {} as never,
      ORG,
      "99999999-9999-4999-8999-999999999999",
      SEARCH,
    ).catch((e: unknown) => e);

    expect(failure).toBeInstanceOf(ProspectingError);
    const error = failure as ProspectingError;

    expect(error.escopo).toBe("campanha");
    expect(error.status).toBe(422);

    expect(error).toHaveProperty("message");
    expect(typeof error.message).toBe("string");
    expect(fetch).not.toHaveBeenCalled();


    const candidate = new ProspectingError("só este candidato", 422, "candidato");
    expect(candidate.escopo).toBe("candidato");
    expect(new ProspectingError("x").escopo).toBe("campanha");
    expect(new ProspectingError("x").status).toBe(422);
  });

  async function campaignTest(org: string): Promise<Campaign> {
    const run = await provedorDeTeste.startSearch("chave", SEARCH);
    return {
      id: "22222222-2222-4222-8222-222222222222",
      organization_id: org,
      name: SEARCH.name,
      search: SEARCH,
      config: null,
      status: "draft",
      search_status: "running",
      run_id: run.id,
      dataset_id: run.defaultDatasetId ?? null,
      next_send_at: new Date("2026-10-03T12:00:00Z"),
      created_at: new Date("2026-10-03T12:00:00Z"),
      error: null,
    };
  }

  it("synchronizeSearch reads the search and results from the chosen provider, without network", async () => {
    const db = fakeDb({ [ORG]: { prospecting: { provider: "teste" } } });
    fetch.mockRejectedValue(new Error("a rede não deve ser usada"));

    await synchronizeSearch(db.client as never, {} as never, (await campaignTest(ORG)) as never);

    expect(fetch).not.toHaveBeenCalled();
    const candidates = db.log.filter((q) => q.sql.startsWith("insert into prospecting_candidates"));
    expect(candidates).toHaveLength(SEARCH.limit);
    expect(db.log.some((q) => q.sql.includes("search_status='succeeded'"))).toBe(true);
  });

  it("outside of NODE_ENV=test the 'test' provider does not exist: no campaign or candidate is written", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const db = fakeDb({ [ORG]: { prospecting: { provider: "teste" } } });

    const failure = await createSearch(
      db.pool as never,
      {} as never,
      ORG,
      "66666666-6666-4666-8666-666666666666",
      SEARCH,
    ).catch((e: unknown) => e);
    expect(failure).toBeInstanceOf(ProspectingError);
    expect((failure as Error).message).toContain("Unknown search provider in this organization:");

    await expect(
      synchronizeSearch(db.client as never, {} as never, (await campaignTest(ORG)) as never),
    ).rejects.toBeInstanceOf(ProspectingError);

    expect(db.log.some((q) => q.sql.startsWith("insert into prospecting_campaigns"))).toBe(false);
    expect(db.log.some((q) => q.sql.startsWith("insert into prospecting_candidates"))).toBe(false);
    expect(fetch).not.toHaveBeenCalled();
  });
});
