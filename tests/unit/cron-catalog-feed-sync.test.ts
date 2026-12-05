import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as PisoOcioso from "@/lib/cron/piso-ocioso";

const ORG_ID = "22222222-2222-4222-8222-222222222222";

const state = vi.hoisted(() => ({

  ordem: [] as string[],
  escritas: [] as { tabela: string; tipo: string; valor: unknown }[],
  fontes: [] as unknown[],
  produtos: [] as unknown[],
  portaoOcioso: true,

  moduloLigado: true,
}));

function chain(table: string) {
  const step: Record<string, unknown> = {};
  const record = (type: string) => (value?: unknown) => {
    if (type === "insert" || type === "update" || type === "delete" || type === "upsert") {
      state.escritas.push({ tabela: table, tipo: type, valor: value });
    }
    if (table === "catalog_feed_sources" && type === "select") state.ordem.push("leitura:fontes");
    return step;
  };
  for (const verbo of ["select", "insert", "update", "delete", "upsert", "order", "in", "is", "not", "neq", "limit"]) {
    step[verbo] = record(verbo);
  }
  step.eq = () => step;
  step.single = async () => ({ data: null, error: null });
  step.maybeSingle = async () => ({ data: null, error: null });
  step.then = (resolve: (v: unknown) => unknown) => {
    if (table === "catalog_feed_sources") return Promise.resolve({ data: state.fontes, error: null }).then(resolve);


    if (table === "organizations") return Promise.resolve({ data: [], error: null }).then(resolve);
    return Promise.resolve({ data: state.produtos, error: null }).then(resolve);
  };
  return step;
}

const customerFalse = { from: (table: string) => chain(table) };

vi.mock("@/lib/auth/cron-auth", () => ({ authorizeCron: () => true }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => customerFalse }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/catalogo/moeda-da-org", () => ({ organizationCurrency: vi.fn(async () => "BRL") }));
vi.mock("@/lib/catalogo/feed-remoto", () => ({ fetchFeedFromUrl: vi.fn() }));
vi.mock("@/lib/instalacao/modulos", () => ({
  isModuleEnabled: vi.fn(async (db: unknown, module: string) => module === "catalogo_por_feed" && state.moduloLigado),
}));

vi.mock("@/lib/cron/piso-ocioso", async (importOriginal) => {
  const original = await importOriginal<typeof PisoOcioso>();
  return {
    ...original,
    idleResource: vi.fn(async () => {
      state.ordem.push("portao");
      return state.portaoOcioso;
    }),
  };
});

import { fetchFeedFromUrl } from "@/lib/catalogo/feed-remoto";

const order = () => new NextRequest("http://localhost/api/v1/cron/catalog-feed-sync", { method: "GET" });
const dataOf = async (response: Response) => ((await response.json()) as { data: Record<string, unknown> }).data;

beforeEach(() => {
  vi.clearAllMocks();
  state.ordem = [];
  state.escritas = [];
  state.fontes = [];
  state.produtos = [];
  state.portaoOcioso = true;
  state.moduloLigado = true;
  PisoOcioso.forgetSnapshot();
});

afterEach(() => PisoOcioso.forgetSnapshot());

describe("GET /api/v1/cron/catalog-feed-sync — the gate", () => {
  it("idle resource: leaves early and does NOT read anything at the bank", async () => {
    state.fontes = [];
    const { GET } = await import("@/app/api/v1/cron/catalog-feed-sync/route");

    const response = await GET(order());
    const data = await dataOf(response);

    expect(response.status).toBe(200);
    expect(data.pulado).toBe("recurso_ocioso");

    expect(state.ordem).toEqual(["portao"]);
    expect(state.escritas).toEqual([]);
  });

  it("feature in use: the first thing that happens is the gate, and the round WHEEL", async () => {
    state.portaoOcioso = false;
    state.fontes = [];
    const { GET } = await import("@/app/api/v1/cron/catalog-feed-sync/route");

    const response = await GET(order());
    const data = await dataOf(response);

    expect(response.status).toBe(200);
    expect(data.pulado).toBeUndefined();
    expect(state.ordem[0]).toBe("portao");
    expect(state.ordem).toContain("leitura:fontes");
  });
});

describe("GET /api/v1/cron/catalog-feed-sync — a rodada", () => {
  it("synchronizes active source: creates, updates and deactivates without deleting", async () => {
    state.portaoOcioso = false;
    state.fontes = [
      {
        organization_id: ORG_ID,
        url: "https://revenda.example/feed.json",
        formato: "json",
        mapeamento: {},
      },
    ];
    state.produtos = [
      {
        id: "p-1",
        id_externo: "SKU-1",
        nome: "Fone",
        descricao: null,
        preco_cents: 100_000,
        fotos: null,
        quantidade: 0,
        ativo: true,
      },
      {
        id: "p-9",
        id_externo: "SKU-9",
        nome: "Sumiu",
        descricao: null,
        preco_cents: 5_000,
        fotos: null,
        quantidade: 0,
        ativo: true,
      },
    ];
    vi.mocked(fetchFeedFromUrl).mockResolvedValue({
      ok: true,
      texto: JSON.stringify([
        { id: "SKU-1", nome: "Fone", preco: "1.200,00" },
        { id: "SKU-2", nome: "Carregador", preco: 89.9 },
      ]),
    });

    const { GET } = await import("@/app/api/v1/cron/catalog-feed-sync/route");
    const response = await GET(order());
    const data = (await dataOf(response)) as { fontes: { criados: number; atualizados: number; desativados: number }[] };

    expect(data.fontes[0]).toMatchObject({ criados: 1, atualizados: 1, desativados: 1 });
    expect(state.escritas.filter((e) => e.tipo === "delete")).toEqual([]);
    expect(state.escritas.some((e) => e.tipo === "update" && (e.valor as { ativo?: boolean }).ativo === false)).toBe(true);
  });

  it("Defective font does not undo the others", async () => {
    state.portaoOcioso = false;
    state.fontes = [
      { organization_id: ORG_ID, url: "https://ruim.example/feed.json", formato: "json", mapeamento: {} },
      { organization_id: "33333333-3333-4333-8333-333333333333", url: "https://boa.example/feed.json", formato: "json", mapeamento: {} },
    ];
    vi.mocked(fetchFeedFromUrl).mockImplementation(async (url: string) => {
      if (url.includes("ruim")) return { ok: false, motivo: "a origem respondeu 500" };
      return { ok: true, texto: JSON.stringify([{ id: "SKU-2", nome: "Carregador", preco: 89.9 }]) };
    });

    const { GET } = await import("@/app/api/v1/cron/catalog-feed-sync/route");
    const response = await GET(order());
    const data = (await dataOf(response)) as { fontes: { falhou?: string; criados: number }[] };

    expect(data.fontes).toHaveLength(2);
    expect(data.fontes[0]!.falhou).toContain("500");
    expect(data.fontes[1]).toMatchObject({ criados: 1 });
  });
});

describe("catalog-feed-sync — module `catalogo_por_feed` off", () => {
  const sourceRegistered = {
    id: "f-1",
    organization_id: ORG_ID,
    url: "https://revenda.example/feed.json",
    formato: "json",
    mapeamento: {},
    falhas_seguidas: 0,
  };

  it("syncFonts DOES NOT read font, DO NOT search URL and DO NOT write — even with active font registered", async () => {
    state.moduloLigado = false;
    state.fontes = [sourceRegistered];
    vi.mocked(fetchFeedFromUrl).mockResolvedValue({ ok: true, texto: "[]" });
    const { sincronizarFontes: syncSources } = await import("@/app/api/v1/cron/catalog-feed-sync/route");

    const result = await syncSources(customerFalse as never);

    expect(result).toBeNull();
    expect(state.ordem).not.toContain("leitura:fontes");
    expect(vi.mocked(fetchFeedFromUrl)).not.toHaveBeenCalled();
    expect(state.escritas).toEqual([]);
  });

  it("by route: responds `modulo_desligado` and nothing goes out to the internet", async () => {
    state.moduloLigado = false;
    state.portaoOcioso = false;
    state.fontes = [sourceRegistered];
    const { GET } = await import("@/app/api/v1/cron/catalog-feed-sync/route");

    const response = await GET(order());

    expect(response.status).toBe(200);
    expect((await dataOf(response)).pulado).toBe("modulo_desligado");
    expect(vi.mocked(fetchFeedFromUrl)).not.toHaveBeenCalled();
    expect(state.escritas).toEqual([]);
  });

  it("positive control: ON, the same source is read and the feed is fetched", async () => {
    state.fontes = [sourceRegistered];
    vi.mocked(fetchFeedFromUrl).mockResolvedValue({ ok: true, texto: JSON.stringify([{ id: "SKU-1", nome: "Fone", preco: 10 }]) });
    const { sincronizarFontes: syncSources } = await import("@/app/api/v1/cron/catalog-feed-sync/route");

    const result = await syncSources(customerFalse as never);

    expect(result).toHaveLength(1);
    expect(state.ordem).toContain("leitura:fontes");
    expect(vi.mocked(fetchFeedFromUrl)).toHaveBeenCalledWith(sourceRegistered.url);
  });
});

describe("catalog-feed-sync — repeated failure does not mute", () => {
  const source = (failures: number) => ({
    id: "f-1",
    organization_id: ORG_ID,
    url: "https://ruim.example/feed.json",
    formato: "json",
    mapeamento: {},
    falhas_seguidas: failures,
  });

  it("the failure remains at the source, with the account and the reason — and does not issue a warning before the limit", async () => {
    state.fontes = [source(0)];
    vi.mocked(fetchFeedFromUrl).mockResolvedValue({ ok: false, motivo: "a origem respondeu 500" });
    const { sincronizarFontes: syncSources } = await import("@/app/api/v1/cron/catalog-feed-sync/route");

    await syncSources(customerFalse as never);

    const trace = state.escritas.find((e) => e.tabela === "catalog_feed_sources" && e.tipo === "update");
    expect(trace?.valor).toMatchObject({ falhas_seguidas: 1, ultimo_erro: "a origem respondeu 500" });
    expect(state.escritas.some((e) => e.tabela === "agent_inbox_items")).toBe(false);
  });

  it("the 3rd failure in a row opens a warning in the Central, from the source organization", async () => {
    state.fontes = [source(2)];
    vi.mocked(fetchFeedFromUrl).mockResolvedValue({ ok: false, motivo: "a origem respondeu 500" });
    const { sincronizarFontes: syncSources, LIMITE_DE_FALHAS: LIMIT_OF_FAILURES } = await import("@/app/api/v1/cron/catalog-feed-sync/route");
    expect(LIMIT_OF_FAILURES).toBe(3);

    await syncSources(customerFalse as never);

    const notices = state.escritas.filter((e) => e.tabela === "agent_inbox_items" && e.tipo === "insert");
    expect(notices).toHaveLength(1);
    expect(notices[0]!.valor).toMatchObject({ organization_id: ORG_ID, kind: "other", ref_kind: "catalog_feed_source", ref_id: "f-1" });
  });

  it("the 4th failure does not trigger another warning (one per sequence, not one per beat)", async () => {
    state.fontes = [source(3)];
    vi.mocked(fetchFeedFromUrl).mockResolvedValue({ ok: false, motivo: "a origem respondeu 500" });
    const { sincronizarFontes: syncSources } = await import("@/app/api/v1/cron/catalog-feed-sync/route");

    await syncSources(customerFalse as never);

    expect(state.escritas.some((e) => e.tabela === "agent_inbox_items" && e.tipo === "insert")).toBe(false);
  });

  it("The first successful reading resets the count and resolves the warning", async () => {
    state.fontes = [{ ...source(4), url: "https://boa.example/feed.json" }];
    vi.mocked(fetchFeedFromUrl).mockResolvedValue({ ok: true, texto: JSON.stringify([{ id: "SKU-1", nome: "Fone", preco: 10 }]) });
    const { sincronizarFontes: syncSources } = await import("@/app/api/v1/cron/catalog-feed-sync/route");

    await syncSources(customerFalse as never);

    const trace = state.escritas.find((e) => e.tabela === "catalog_feed_sources" && e.tipo === "update");
    expect(trace?.valor).toMatchObject({ falhas_seguidas: 0, ultimo_erro: null });
    const resolvido = state.escritas.find((e) => e.tabela === "agent_inbox_items" && e.tipo === "update");
    expect(resolvido?.valor).toMatchObject({ status: "resolved" });
  });
});

describe("catalog-feed-sync — proportional ceiling is round FAIL", () => {
  it("feed that would remove more than half of the line: nothing is written in the catalog, and the failure counts towards the warning", async () => {
    state.fontes = [
      { id: "f-1", organization_id: ORG_ID, url: "https://revenda.example/feed.json", formato: "json", mapeamento: {}, falhas_seguidas: 2 },
    ];
    state.produtos = Array.from({ length: 12 }, (_, i) => ({
      id: `p-${i}`,
      id_externo: `SKU-${i}`,
      nome: `Item ${i}`,
      descricao: null,
      preco_cents: 100_000,
      fotos: null,
      quantidade: 0,
      ativo: true,
    }));

    vi.mocked(fetchFeedFromUrl).mockResolvedValue({
      ok: true,
      texto: JSON.stringify([
        { id: "SKU-0", nome: "Item 0", preco: "1.000,00" },
        { id: "SKU-1", nome: "Item 1", preco: "1.000,00" },
      ]),
    });
    const { sincronizarFontes: syncSources } = await import("@/app/api/v1/cron/catalog-feed-sync/route");

    const [result] = (await syncSources(customerFalse as never))!;

    expect(result!.falhou).toContain("10 of 12");
    expect(state.escritas.filter((e) => e.tabela === "catalog_products")).toEqual([]);
    const trace = state.escritas.find((e) => e.tabela === "catalog_feed_sources" && e.tipo === "update");
    expect(trace?.valor).toMatchObject({ falhas_seguidas: 3 });
    expect(state.escritas.some((e) => e.tabela === "agent_inbox_items" && e.tipo === "insert")).toBe(true);
  });
});
