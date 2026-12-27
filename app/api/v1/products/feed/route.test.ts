import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { requireRole } from "@/lib/auth/require-role";
import { organizationCurrency } from "@/lib/catalog/org-currency";
import { fetchFeedFromUrl } from "@/lib/catalog/feed-remote";
import { createClient } from "@/lib/supabase/server";

const USER_ID = "11111111-1111-4111-8111-111111111111";
const ORG_ID = "22222222-2222-4222-8222-222222222222";

const state = vi.hoisted(() => ({
  escritas: [] as { tabela: string; tipo: string; valor: unknown }[],
  /** The `organization_id` values the route passed to `.eq()`. */
  equais: [] as [string, unknown][],
  produtos: [] as unknown[],
  /** The installation's `catalogo_por_feed` flag. */
  moduloLigado: true,
}));

/** Fake client: counts WRITES and returns the configured rows on reads. */
function chain(table: string) {
  const step: Record<string, unknown> = {};
  const record = (kind: string) => (value?: unknown) => {
    if (kind === "insert" || kind === "update" || kind === "delete" || kind === "upsert") {
      state.escritas.push({ tabela: table, tipo: kind, valor: value });
    }
    return step;
  };
  for (const verbo of ["select", "insert", "update", "delete", "upsert", "in", "order", "limit", "is", "not"]) {
    step[verbo] = record(verbo);
  }
  step.eq = (column: string, value: unknown) => {
    state.equais.push([column, value]);
    return step;
  };
  step.single = async () => ({ data: null, error: null });
  step.maybeSingle = async () => ({ data: null, error: null });
  // Awaiting the query chain returns the configured read result.
  step.then = (resolve: (v: unknown) => unknown) =>
    Promise.resolve({ data: state.produtos, error: null }).then(resolve);
  return step;
}

const fakeClient = { from: (table: string) => chain(table) };

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => fakeClient }));
vi.mock("@/lib/installation/modules", () => ({
  isModuleEnabled: vi.fn(async (_db: unknown, moduleFlag: string) => moduleFlag === "catalogo_por_feed" && state.moduloLigado),
}));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));
vi.mock("@/lib/catalog/feed-remote", () => ({ fetchFeedFromUrl: vi.fn() }));
vi.mock("@/lib/catalog/org-currency", () => ({ organizationCurrency: vi.fn(async () => "BRL") }));
vi.mock("@/lib/catalog/photos-by-url", () => ({
  storePhotosByUrl: vi.fn(async ({ produtoId: productId, urls }: { produtoId: string; urls: string[] }) => ({
    ok: true,
    caminhos: urls.map((url: string, i: number) => `${ORG_ID}/${productId}/${i}-${url.split("/").pop()}`),
  })),
}));
vi.mock("@/lib/catalog/photos-in-bucket", () => ({ deleteFromBucket: vi.fn(async () => undefined) }));

function request(body: unknown): NextRequest {
  return new NextRequest("http://localhost/api/v1/products/feed", {
    method: "POST",
    body: JSON.stringify(body),
    headers: { "content-type": "application/json" },
  });
}

const existingProduct = {
  id: "p-existente",
  external_id: "SKU-1",
  name: "Fone Bluetooth",
  description: null,
  price_cents: 100_000,
  photos: null,
  quantity: 0,
  is_active: true,
};

const ITEMS = [
  // existing product, new price
  { id: "SKU-1", name: "Fone Bluetooth", preco: "1.200,00" },
  // new product
  { id: "SKU-2", nome: "Carregador turbo", preco: 89.9 },
];

/** The product missing from the feed must be DEACTIVATED but stay in the table. */
const MISSING_PRODUCT = {
  ...existingProduct,
  id: "p-sumiu",
  external_id: "SKU-9",
  name: "Capa antiga",
};

beforeEach(() => {
  vi.clearAllMocks();
  state.escritas = [];
  state.equais = [];
  state.produtos = [existingProduct, MISSING_PRODUCT];
  state.moduloLigado = true;
  vi.mocked(createClient).mockResolvedValue(fakeClient as never);
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: { id: USER_ID, idioma: "pt" },
    org: { orgId: ORG_ID },
  } as never);
  vi.mocked(organizationCurrency).mockResolvedValue("BRL");
});

describe("POST /api/v1/products/feed — dry_run", () => {
  it("returns the plan and writes NOTHING", async () => {
    const { POST } = await import("./route");

    const res = await POST(request({ itens: ITEMS }));
    const body = (await res.json()) as { data: { aplicado: boolean; resumo: Record<string, number> } };

    expect(res.status).toBe(200);
    expect(body.data.aplicado).toBe(false);
    expect(body.data.resumo).toMatchObject({ criar: 1, atualizar: 1, desativar: 1, inalterados: 0 });
    // Verify the criterion: no writes of any kind.
    expect(state.escritas).toEqual([]);
  });

  it("a URL dry_run does not save the source either", async () => {
    vi.mocked(fetchFeedFromUrl).mockResolvedValue({ ok: true, texto: JSON.stringify(ITEMS) });
    const { POST } = await import("./route");

    const res = await POST(request({ url: "https://revenda.example/feed.json" }));

    expect(res.status).toBe(200);
    expect(state.escritas).toEqual([]);
  });
});

describe("POST /api/v1/products/feed — apply", () => {
  it("creates, updates, and DEACTIVATES (never deletes)", async () => {
    const { POST } = await import("./route");

    const res = await POST(request({ itens: ITEMS, dry_run: false }));
    const body = (await res.json()) as { data: { aplicado: boolean; resumo: Record<string, number> } };

    expect(res.status).toBe(200);
    expect(body.data.aplicado).toBe(true);
    expect(body.data.resumo).toMatchObject({ criados: 1, atualizados: 1, desativados: 1 });

    const inserts = state.escritas.filter((e) => e.tipo === "insert");
    expect(inserts).toHaveLength(1);
    expect(inserts[0]!.valor).toMatchObject({ external_id: "SKU-2", source: "feed", organization_id: ORG_ID });

    // A product removed from the feed gets an UPDATE with `ativo = false`…
    const desativacao = state.escritas.find(
      (e) => e.tipo === "update" && (e.valor as { is_active?: boolean }).is_active === false,
    );
    expect(desativacao).toBeDefined();
    // …and there is NO DELETE: keep the row for conversations and proposals
    // that reference it.
    expect(state.escritas.filter((e) => e.tipo === "delete")).toEqual([]);
  });

  it("saves the source when supplied by URL", async () => {
    vi.mocked(fetchFeedFromUrl).mockResolvedValue({ ok: true, texto: JSON.stringify(ITEMS) });
    const { POST } = await import("./route");

    const res = await POST(request({ url: "https://revenda.example/feed.json", dry_run: false }));

    expect(res.status).toBe(200);
    const upsert = state.escritas.find((e) => e.tipo === "upsert");
    expect(upsert?.tabela).toBe("catalog_feed_sources");
    expect(upsert?.valor).toMatchObject({ organization_id: ORG_ID, url: "https://revenda.example/feed.json" });
  });

  it("downloads feed photos and saves the PATH, not the URL", async () => {
    const { POST } = await import("./route");

    await POST(
      request({
        dry_run: false,
        itens: [{ id: "SKU-3", nome: "Película", preco: 19.9, fotos: "https://cdn.example/a.jpg|https://cdn.example/b.jpg" }],
      }),
    );

    const insert = state.escritas.find((e) => e.tipo === "insert");
    const fotos = (insert?.valor as { photos?: string[] }).photos ?? [];
    expect(fotos).toHaveLength(2);
    expect(fotos.every((path) => path.startsWith(`${ORG_ID}/`))).toBe(true);
    expect(fotos.some((path) => path.startsWith("http"))).toBe(false);
  });
});

describe("POST /api/v1/products/feed — authorization and scope", () => {
  it("without the `manager` role, returns 403 without writing", async () => {
    const denied = new Response(JSON.stringify({ error: { code: "forbidden_role" } }), { status: 403 });
    vi.mocked(requireRole).mockResolvedValue({
      ok: false,
      response: denied,
    } as never);
    const { POST } = await import("./route");

    const res = await POST(request({ itens: ITEMS, dry_run: false }));

    expect(res.status).toBe(403);
    expect(state.escritas).toEqual([]);
    expect(vi.mocked(requireRole).mock.calls[0]?.[0]).toBe("manager");
  });

  it("the organization comes from the COOKIE; the body `organization_id` is ignored", async () => {
    const { POST } = await import("./route");

    await POST(
      request({
        dry_run: false,
        organization_id: "99999999-9999-4999-8999-999999999999",
        itens: [{ id: "SKU-4", nome: "Suporte", preco: 49 }],
      }),
    );

    const scopes = state.equais.filter(([column]) => column === "organization_id").map(([, value]) => value);
    expect(scopes.length).toBeGreaterThan(0);
    expect(new Set(scopes)).toEqual(new Set([ORG_ID]));
    const insert = state.escritas.find((e) => e.tipo === "insert");
    expect((insert?.valor as { organization_id?: string }).organization_id).toBe(ORG_ID);
  });
});

describe("POST /api/v1/products/feed — `catalogo_por_feed` module disabled (doc 322, A)", () => {
  it("returns 404 without fetching the URL, reading the catalog, or writing", async () => {
    state.moduloLigado = false;
    vi.mocked(fetchFeedFromUrl).mockResolvedValue({ ok: true, texto: JSON.stringify(ITEMS) });
    const { POST } = await import("./route");

    const res = await POST(request({ url: "https://revenda.example/feed.json", dry_run: false }));

    expect(res.status).toBe(404);
    expect(vi.mocked(fetchFeedFromUrl)).not.toHaveBeenCalled();
    expect(vi.mocked(requireRole)).not.toHaveBeenCalled();
    expect(state.equais).toEqual([]);
    expect(state.escritas).toEqual([]);
  });

  it("applying by URL resets the source failure count and resolves the Central notice", async () => {
    vi.mocked(fetchFeedFromUrl).mockResolvedValue({ ok: true, texto: JSON.stringify(ITEMS) });
    const { POST } = await import("./route");

    await POST(request({ url: "https://revenda.example/feed.json", dry_run: false }));

    const upsert = state.escritas.find((e) => e.tipo === "upsert");
    expect(upsert?.valor).toMatchObject({ consecutive_failures: 0, last_error: null });
    const resolvido = state.escritas.find((e) => e.tabela === "agent_inbox_items" && e.tipo === "update");
    expect(resolvido?.valor).toMatchObject({ status: "resolved" });
  });
});

describe("POST /api/v1/products/feed — proportional limit", () => {
  const manyProducts = () =>
    Array.from({ length: 12 }, (_, i) => ({ ...existingProduct, id: `p-${i}`, external_id: `SKU-${i}`, name: `Item ${i}` }));

  it("dry_run returns the rejection for the UI to display", async () => {
    state.produtos = manyProducts();
    const { POST } = await import("./route");

    const res = await POST(request({ itens: [{ id: "SKU-0", nome: "Item 0", preco: "1.000,00" }] }));
    const body = (await res.json()) as { data: { recusa: string | null } };

    expect(res.status).toBe(200);
    expect(body.data.recusa).toContain("11 of 12 active products");
  });

  it("applying a rejected sync returns 422 without writing anything", async () => {
    state.produtos = manyProducts();
    const { POST } = await import("./route");

    const res = await POST(request({ itens: [{ id: "SKU-0", nome: "Item 0", preco: "1.000,00" }], dry_run: false }));

    expect(res.status).toBe(422);
    expect(state.escritas).toEqual([]);
  });
});
