import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { PATCH } from "@/app/api/v1/products/[id]/route";
import { POST } from "@/app/api/v1/products/route";
import { requireRole } from "@/lib/auth/require-role";
import { apagarDoBucket } from "@/lib/catalogo/fotos-no-bucket";
import { guardarFotosPorUrl } from "@/lib/catalogo/fotos-por-url";
import { createClient } from "@/lib/supabase/server";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));
vi.mock("@/lib/catalogo/moeda-da-org", () => ({ moedaDaOrganizacao: vi.fn(async () => "BRL") }));
vi.mock("@/lib/catalogo/fotos-por-url", () => ({ guardarFotosPorUrl: vi.fn() }));
vi.mock("@/lib/catalogo/fotos-no-bucket", () => ({ apagarDoBucket: vi.fn(async () => undefined) }));

const ORG = "22222222-2222-4222-8222-222222222222";
const USER = "11111111-1111-4111-8111-111111111111";
const PRODUCT = "33333333-3333-4333-8333-333333333333";
const URL = "https://cdn.loja.test/carro/frente.jpg";
const URL_B = "https://cdn.loja.test/carro/painel.jpg";


let insertions: Array<Record<string, unknown>> = [];
let updates: Array<Record<string, unknown>> = [];

let rowCurrent: { id: string; fotos: string[] | null } | null = null;

let errorDatabase: { code: string } | null = null;


function query(resolve: () => { data: unknown; error: unknown }) {
  const elo: Record<string, unknown> = {};
  elo.eq = () => elo;
  elo.neq = () => elo;
  elo.or = () => elo;
  elo.in = () => elo;
  elo.order = () => elo;
  elo.limit = () => elo;
  elo.maybeSingle = async () => resolve();
  elo.single = async () => resolve();
  elo.select = () => elo;
  return elo;
}

function buildWorld() {
  insertions = [];
  updates = [];
  rowCurrent = null;
  errorDatabase = null;



  vi.mocked(guardarFotosPorUrl).mockReset();
  vi.mocked(apagarDoBucket).mockClear();

  vi.mocked(requireRole).mockImplementation(
    async () =>
      ({
        ok: true,
        user: { id: USER, idioma: "pt-BR" },
        org: { orgId: ORG, name: "Store", role: "manager" },
      }) as never,
  );

  vi.mocked(guardarFotosPorUrl).mockImplementation(async ({ produtoId: productId, urls }) => ({
    ok: true,
    caminhos: urls.map((_, i) => `${ORG}/${productId}/foto-${i + 1}.jpg`),
  }));

  const from = (table: string) => ({
    insert: (row: Record<string, unknown>) => {
      insertions.push(row);
      const recorded = { ...row, id: (row.id as string) ?? PRODUCT };
      return query(() => (errorDatabase ? { data: null, error: errorDatabase } : { data: recorded, error: null }));
    },
    update: (change: Record<string, unknown>) => {
      updates.push(change);
      if (errorDatabase) return query(() => ({ data: null, error: errorDatabase }));
      return query(() => ({
        data: rowCurrent
          ? { ...rowCurrent, ...change, id: rowCurrent.id }
          : null,
        error: null,
      }));
    },
    select: () => query(() => ({ data: rowCurrent, error: null })),
    delete: () => query(() => ({ data: null, error: null })),
    __tabela: table,
  });

  vi.mocked(createClient).mockResolvedValue({ from } as never);
}

function body(json: unknown): NextRequest {
  return new NextRequest("http://localhost/api/v1/products", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(json),
  });
}

function orderOfPatch(id: string, json: unknown): NextRequest {
  return new NextRequest(`http://localhost/api/v1/products/${id}`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(json),
  });
}

const productNew = { codigo: "CARRO-1", nome: "Fiat Uno 2019", preco_cents: 4590000 };

describe("#3587 — photos by URL in Product API", () => {
  beforeEach(() => {
    buildWorld();
  });

  it("POST saves both photos, in the order sent", async () => {
    const answer = await POST(body({ ...productNew, fotos: [URL, URL_B] }));
    const json = (await answer.json()) as { data?: { id: string; fotos?: string[] } };

    expect(answer.status).toBe(201);
    expect(guardarFotosPorUrl).toHaveBeenCalledTimes(1);
    expect(vi.mocked(guardarFotosPorUrl).mock.calls[0]![0]).toMatchObject({ orgId: ORG, urls: [URL, URL_B] });

    const recorded = insertions[0]!;
    const paths = recorded.fotos as string[];
    expect(paths).toHaveLength(2);

    expect(paths[0]).toMatch(/\/foto-1\.jpg$/);
    expect(paths[1]).toMatch(/\/foto-2\.jpg$/);

    expect(paths.every((c) => c.startsWith(`${ORG}/${recorded.id as string}/`))).toBe(true);
    expect(json.data?.fotos).toEqual(paths);
  });

  it("POST refuses full body with more than 5 photos", async () => {
    const six = Array.from({ length: 6 }, (_, i) => `https://cdn.loja.test/carro/${i + 1}.jpg`);

    const answer = await POST(body({ ...productNew, fotos: six }));
    const json = (await answer.json()) as { error: { code: string; details?: { fotos?: string[] } } };

    expect(answer.status).toBe(422);
    expect(json.error.code).toBe("validation_failed");
    expect((json.error.details?.fotos ?? []).join(" ")).toContain("5");

    expect(guardarFotosPorUrl).not.toHaveBeenCalled();
    expect(insertions).toHaveLength(0);
  });

  it("POST refuses non-http(s) URL, naming item", async () => {
    const answer = await POST(body({ ...productNew, fotos: [URL, "ftp://cdn.loja.test/carro/painel.jpg"] }));
    const json = (await answer.json()) as { error: { code: string; details?: { fotos?: string[] } } };

    expect(answer.status).toBe(422);
    expect((json.error.details?.fotos ?? []).join(" ")).toContain("ftp://cdn.loja.test/carro/painel.jpg");
    expect(guardarFotosPorUrl).not.toHaveBeenCalled();
    expect(insertions).toHaveLength(0);
  });

  it("POST refuses when a photo doesn't download — and doesn't save the product halfway", async () => {
    vi.mocked(guardarFotosPorUrl).mockResolvedValue({
      ok: false,
      motivo: `não consegui baixar a foto (HTTP 404): ${URL_B}`,
    });

    const answer = await POST(body({ ...productNew, fotos: [URL, URL_B] }));
    const json = (await answer.json()) as { error: { code: string; message: string; details?: { fotos?: string[] } } };

    expect(answer.status).toBe(422);
    expect(json.error.code).toBe("validation_failed");

    expect(`${json.error.message} ${(json.error.details?.fotos ?? []).join(" ")}`).toContain("HTTP 404");
    expect(insertions).toHaveLength(0);
  });

  it("POST that encounters a repeated code (409) deletes the photos you have already downloaded", async () => {
    errorDatabase = { code: "23505" };

    const answer = await POST(body({ ...productNew, fotos: [URL, URL_B] }));
    const json = (await answer.json()) as { error: { code: string } };

    expect(answer.status).toBe(409);
    expect(json.error.code).toBe("conflict");
    const { produtoId: productId } = vi.mocked(guardarFotosPorUrl).mock.calls[0]![0];
    const baixadas = [`${ORG}/${productId}/foto-1.jpg`, `${ORG}/${productId}/foto-2.jpg`];

    expect(apagarDoBucket).toHaveBeenCalledWith(ORG, productId, baixadas, expect.any(String));
  });

  it("PATCH whose update fails deletes new photos and preserves old ones", async () => {
    const old = `${ORG}/${PRODUCT}/00000000-0000-4000-8000-000000000001.jpg`;
    rowCurrent = { id: PRODUCT, fotos: [old] };
    errorDatabase = { code: "23505" };

    const answer = await PATCH(orderOfPatch(PRODUCT, { fotos: [URL, URL_B] }), {
      params: Promise.resolve({ id: PRODUCT }),
    });

    expect(answer.status).toBe(409);
    const newValue = [`${ORG}/${PRODUCT}/foto-1.jpg`, `${ORG}/${PRODUCT}/foto-2.jpg`];
    expect(apagarDoBucket).toHaveBeenCalledTimes(1);
    expect(apagarDoBucket).toHaveBeenCalledWith(ORG, PRODUCT, newValue, expect.any(String));

    expect(vi.mocked(apagarDoBucket).mock.calls.flatMap((c) => c[2])).not.toContain(old);
  });

  it("PATCH changes the set of photos and deletes the files that were left", async () => {
    const old = `${ORG}/${PRODUCT}/00000000-0000-4000-8000-000000000001.jpg`;
    rowCurrent = { id: PRODUCT, fotos: [old] };

    const answer = await PATCH(orderOfPatch(PRODUCT, { fotos: [URL, URL_B] }), {
      params: Promise.resolve({ id: PRODUCT }),
    });
    const json = (await answer.json()) as { data?: { fotos?: string[] } };

    expect(answer.status).toBe(200);

    expect(updates).toHaveLength(1);
    const paths = updates[0]!.fotos as string[];
    expect(paths).toHaveLength(2);

    expect(paths).not.toContain(old);
    expect(paths.every((c) => c.startsWith(`${ORG}/${PRODUCT}/`))).toBe(true);
    expect(json.data?.fotos).toEqual(paths);

    expect(apagarDoBucket).toHaveBeenCalledWith(ORG, PRODUCT, [old], expect.any(String));
  });

  it("PATCH of a product that is not from this organization responds 404 and does not download anything", async () => {
    rowCurrent = null;

    const answer = await PATCH(orderOfPatch(PRODUCT, { fotos: [URL] }), {
      params: Promise.resolve({ id: PRODUCT }),
    });

    expect(answer.status).toBe(404);
    expect(guardarFotosPorUrl).not.toHaveBeenCalled();
    expect(updates).toHaveLength(0);
  });
});
