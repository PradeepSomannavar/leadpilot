// @vitest-environment node
//
// Real multipart (File/FormData) requires the Node realm. jsdom (the project
// default) has its own File/FormData, which corrupts the body in NextRequest's
// multipart parser (undici). The same finding is documented in
// app/api/v1/ai/skills/import/route.test.ts.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { requestWithSize } from "@/tests/helpers/request-with-size";
import { NextRequest } from "next/server";

import { requireRole } from "@/lib/auth/require-role";
import { audit } from "@/lib/audit";
import { photoBelongsToProduct } from "@/lib/catalog/photos";
import { readSpreadsheet } from "@/lib/catalog/spreadsheet";
import { createClient } from "@/lib/supabase/server";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));

const USER_ID = "11111111-1111-4111-8111-111111111111";
const ORG_ID = "22222222-2222-4222-8222-222222222222";

/** Each `.upsert()`/`.insert()` call on `catalog_products`, in call order. */
let upserts: Array<Array<Record<string, unknown>>> = [];
/** Only calls made with `insert` — the new-product group that includes a photo. */
let insercoes: Array<Array<Record<string, unknown>>> = [];
/** Each `.update()` on `catalog_products` — the separate description step — with its filters. */
let atualizacoes: Array<{ valores: Record<string, unknown>; filtros: Array<[string, unknown]> }> = [];

const fixedIds = new Map<string, string>();

function idDe(codigo: string): string {
  const existing = fixedIds.get(codigo);
  if (existing) return existing;
  const id = `55555555-5555-4555-8555-${String(fixedIds.size + 1).padStart(12, "0")}`;
  fixedIds.set(codigo, id);
  return id;
}

function supabaseWith(
  moedaDaOrg: string,
  existingCodes: string[],
  {
    falhaNaLeitura: readFailure = false,
    fotosPorCodigo: photosByCode = {},
    codigosRecusados: rejectedCodes = [],
  }: { falhaNaLeitura?: boolean; fotosPorCodigo?: Record<string, string[]>; codigosRecusados?: string[] } = {},
) {
  const write = (rows: Array<Record<string, unknown>>) =>
    Promise.resolve({
      error: rows.some((row) => rejectedCodes.includes(String(row.codigo)))
        ? { code: "23514", message: "gravação recusada pelo banco" }
        : null,
    });
  return {
    from: (table: string) => {
      if (table === "organizations") {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({ data: { currency: moedaDaOrg }, error: null }),
            }),
          }),
        };
      }
      // catalog_products
      return {
      // Page by page, like PostgREST: `range` includes both endpoints.
        select: () => ({
          eq: () => ({
            order: () => ({
              range: async (de: number, to: number) =>
                readFailure
                  ? { data: null, error: { message: "conexão recusada" } }
                  : {
                      data: existingCodes.slice(de, to + 1).map((codigo) => ({
                        id: idDe(codigo),
                        codigo,
                        fotos: photosByCode[codigo] ?? null,
                      })),
                      error: null,
                    },
            }),
          }),
        }),
        upsert: (rows: Array<Record<string, unknown>>) => {
          upserts.push(rows);
          return write(rows);
        },
        insert: (rows: Array<Record<string, unknown>>) => {
          insercoes.push(rows);
          upserts.push(rows);
          return write(rows);
        },
        update: (values: Record<string, unknown>) => {
          const record = { valores: values, filtros: [] as Array<[string, unknown]> };
          atualizacoes.push(record);
          const q: Record<string, unknown> = {};
          Object.assign(q, {
            eq: (column: string, value: unknown) => {
              record.filtros.push([column, value]);
              return q;
            },
            then: (ok: (v: unknown) => unknown) => ok({ error: null }),
          });
          return q;
        },
      };
    },
  };
}

function csv(rows: string): File {
  const conteudo = `codigo,nome,preco\n${rows}`;
  return new File([conteudo], "catalogo.csv", { type: "text/csv" });
}

function request(file: File): Promise<NextRequest> {
  const form = new FormData();
  form.set("file", file);
  return requestWithSize("http://localhost/api/v1/products/import", { method: "POST", body: form });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  upserts = [];
  insercoes = [];
  atualizacoes = [];
  fixedIds.clear();
  sonda.uploads.length = 0;
  sonda.removidos.length = 0;
  sonda.guardadas.length = 0;
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: { id: USER_ID },
    org: { orgId: ORG_ID },
  } as never);
});

describe("POST /api/v1/products/import — reimporting does not overwrite currency for existing products", () => {
  it("a NEW product inherits the organization's currency", async () => {
    vi.mocked(createClient).mockResolvedValue(supabaseWith("MXN", []) as never);
    const { POST } = await import("./route");

    await POST(await request(csv("IP15,iPhone 15,5499,00")));

    expect(upserts).toHaveLength(1);
    expect(upserts[0]![0]).toMatchObject({ codigo: "IP15", moeda: "MXN" });
  });

  it("an EXISTING product's currency is untouched even if the organization changed currency", async () => {
    vi.mocked(createClient).mockResolvedValue(supabaseWith("MXN", ["AND-01"]) as never);
    const { POST } = await import("./route");

    await POST(await request(csv("AND-01,Galaxy S24,3999,00")));

    const existingRow = upserts.flat().find((l) => l.codigo === "AND-01");
    expect(existingRow).toBeDefined();
    expect(existingRow).not.toHaveProperty("moeda");
  });

  it("a spreadsheet with both cases writes each group in the correct shape", async () => {
    vi.mocked(createClient).mockResolvedValue(supabaseWith("USD", ["AND-01"]) as never);
    const { POST } = await import("./route");

    await POST(
      await request(csv("IP15,iPhone 15,5499,00\nAND-01,Galaxy S24,3999,00")),
    );

    const all = upserts.flat();
    const newProduct = all.find((l) => l.codigo === "IP15");
    const existing = all.find((l) => l.codigo === "AND-01");
    expect(newProduct).toMatchObject({ moeda: "USD" });
    expect(existing).not.toHaveProperty("moeda");
  });
});

describe("POST /api/v1/products/import — the summary counts only confirmed writes", () => {
  it.each([
    {
      caso: "existente recusado não esconde o produto novo que entrou",
      existentes: ["ANTIGO"],
      recusados: ["ANTIGO"],
      linhas: ["ANTIGO,Antigo,10.00", "NOVO,Novo,20.00"],
      criados: 1,
      atualizados: 0,
    },
    {
      caso: "lote parcialmente recusado conta só o existente que passou no reteste",
      existentes: ["ANTIGO", "RECUSADO"],
      recusados: ["RECUSADO"],
      linhas: ["ANTIGO,Antigo,10.00", "RECUSADO,Recusado,30.00", "NOVO,Novo,20.00"],
      criados: 1,
      atualizados: 1,
    },
    {
      caso: "nenhuma gravação confirmada resulta em zero criados e atualizados",
      existentes: ["ANTIGO"],
      recusados: ["ANTIGO"],
      linhas: ["ANTIGO,Antigo,10.00"],
      criados: 0,
      atualizados: 0,
    },
    {
      caso: "produto novo recusado preserva a contagem do existente atualizado",
      existentes: ["ANTIGO"],
      recusados: ["NOVO"],
      linhas: ["ANTIGO,Antigo,10.00", "NOVO,Novo,20.00"],
      criados: 0,
      atualizados: 1,
    },
    {
      caso: "sem falhas continua contando novos e existentes",
      existentes: ["ANTIGO"],
      recusados: [],
      linhas: ["ANTIGO,Antigo,10.00", "NOVO,Novo,20.00"],
      criados: 1,
      atualizados: 1,
    },
  ])("$caso", async ({ existentes: existingProducts, recusados: rejected, linhas: rows, criados: created, atualizados: updated }) => {
    vi.mocked(createClient).mockResolvedValue(
      supabaseWith("BRL", existingProducts, { codigosRecusados: rejected }) as never,
    );
    const { POST } = await import("./route");

    const response = await POST(await request(csv(rows.join("\n"))));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.data.erros).toHaveLength(rejected.length);
    expect(body.data).toMatchObject({ total_linhas: rows.length, criados: created, atualizados: updated });
    expect(audit).toHaveBeenLastCalledWith(expect.objectContaining({
      action: "catalog_product.imported",
      metadata: expect.objectContaining({ criados: created, atualizados: updated, erros: rejected.length }),
    }));
  });
});

describe("POST /api/v1/products/import — product codes are case-insensitive", () => {
  async function importProducts(existingCodes: string[], rows: string) {
    vi.mocked(createClient).mockResolvedValue(supabaseWith("BRL", existingCodes) as never);
    const { POST } = await import("./route");
    const res = await POST(await request(csv(rows)));
    return { status: res.status, corpo: (await res.json()) as { data: Record<string, unknown> } };
  }

  it("ip15 is rejected with a warning when IP15 already exists; no duplicate product is created", async () => {
    const { corpo: body } = await importProducts(["IP15"], "ip15,iPhone 15,4999");

    expect(upserts.flat()).toEqual([]);
    expect(body.data).toMatchObject({ criados: 0, atualizados: 0, total_linhas: 1 });
    expect(body.data.erros).toEqual([
      {
        linha: 2,
        motivo:
          `"ip15": this code is already in the catalog, written "IP15". Upper and lower case don't change the code — write it the same way as in the catalog to update the product.`,
      },
    ]);
  });

  it("a code with the EXACT same casing as the catalog still updates", async () => {
    const { corpo: body } = await importProducts(["IP15"], "IP15,iPhone 15,4999");

    expect(upserts.flat().map((l) => l.codigo)).toEqual(["IP15"]);
    expect(body.data).toMatchObject({ criados: 0, atualizados: 1, erros: [] });
  });

  it("only the differently cased row is rejected; the rest of the spreadsheet is imported", async () => {
    const { corpo: body } = await importProducts(["IP15"], "IP16,iPhone 16,6499\nip15,iPhone 15,4999");

    expect(upserts.flat().map((l) => l.codigo)).toEqual(["IP16"]);
    expect(body.data).toMatchObject({ criados: 1, atualizados: 0 });
    expect(body.data.erros).toHaveLength(1);
  });

  it("checks the ENTIRE catalog, not just the first page", async () => {
    const catalogo = [...Array.from({ length: 1000 }, (_, i) => `A${String(i).padStart(4, "0")}`), "IP15"];
    const { corpo: body } = await importProducts(catalogo, "ip15,iPhone 15,4999");

    expect(upserts.flat()).toEqual([]);
    expect(body.data.erros).toHaveLength(1);
  });

  it("if the catalog cannot be read, nothing is written", async () => {
    vi.mocked(createClient).mockResolvedValue(
      supabaseWith("BRL", [], { falhaNaLeitura: true }) as never,
    );
    const { POST } = await import("./route");

    const res = await POST(await request(csv("ip15,iPhone 15,4999")));

    expect(res.status).toBe(500);
    expect(upserts).toEqual([]);
  });
});

describe("POST /api/v1/products/import — invalid stock never reaches the database", () => {
  it("reimporting negative stock does not overwrite the product; other rows continue", async () => {
    vi.mocked(createClient).mockResolvedValue(supabaseWith("BRL", ["P1"]) as never);
    const { POST } = await import("./route");
    const file = new File([
      "codigo;nome;preco;estoque\nP1;Produto existente;10;-5\nP2;Produto novo;20;3\n",
    ], "catalogo.csv", { type: "text/csv" });

    const res = await POST(await request(file));
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(upserts.flat()).toEqual([
      expect.objectContaining({ codigo: "P2", quantidade: 3, organization_id: ORG_ID }),
    ]);
    expect(body.data).toMatchObject({ total_linhas: 2, criados: 1, atualizados: 0 });
    expect(body.data.erros).toEqual([{
      linha: 2,
      motivo: 'invalid quantity ("-5") — use a whole number from 0 to 2147483647',
    }]);
  });
});

const sonda = vi.hoisted(() => ({
  uploads: [] as Array<{ caminho: string; bytes: Uint8Array; opcoes: Record<string, unknown> }>,
  removidos: [] as string[][],
  guardadas: [] as string[],
}));

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    storage: {
      from: () => ({
        upload: async (path: string, bytes: Uint8Array, options: Record<string, unknown>) => {
          sonda.uploads.push({ caminho: path, bytes, opcoes: options });
          return { error: null };
        },
        remove: async (caminhos: string[]) => {
          sonda.removidos.push(caminhos);
          return { error: null };
        },
      }),
    },
  }),
}));

// The anti-SSRF guard resolves hostnames through DNS and is tested in its own
// suite. Here, verify it is in the request path before any fetch.
vi.mock("@/lib/messaging/media/external-media-url", () => ({
  assertSafeMediaUrl: async (url: string) => {
    sonda.guardadas.push(url);
  },
}));

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00]);
const PHOTO_URL = "https://cdn.revenda.com.br/carro-1/frente.jpg";

const bodyFrom = (bytes: Uint8Array): ArrayBuffer => bytes.slice().buffer as ArrayBuffer;

/** Photo server: each URL returns the response configured by the test (default: 404). */
function servidorDeFotos(
  responses: Record<string, { status?: number; corpo?: Uint8Array; tipo?: string }> = {},
): string[] {
  const requested: string[] = [];
  vi.stubGlobal(
    "fetch",
    async (url: string) => {
      requested.push(url);
      const r = responses[url] ?? { status: 404 };
      return new Response(bodyFrom(r.corpo ?? new Uint8Array()), {
        status: r.status ?? 200,
        headers: { "content-type": r.tipo ?? "image/jpeg" },
      });
    },
  );
  return requested;
}

function spreadsheetWithPhoto(rows: string): File {
  return new File([`codigo,nome,preco,foto\n${rows}\n`], "catalogo.csv", { type: "text/csv" });
}

describe("POST /api/v1/products/import — photo by URL", () => {
  it("new product: stores the photo as OUR file and saves its path on the product", async () => {
    servidorDeFotos({ [PHOTO_URL]: { corpo: JPEG } });
    vi.mocked(createClient).mockResolvedValue(supabaseWith("BRL", []) as never);
    const { POST } = await import("./route");

    const res = await POST(await request(spreadsheetWithPhoto(`IP15,iPhone 15,5499,${PHOTO_URL}`)));
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.data).toMatchObject({ criados: 1, atualizados: 0, erros: [] });

    const row = upserts.flat().find((l) => l.codigo === "IP15")!;
    expect(row.fotos).toHaveLength(1);

    // This is the UI path accepted by agent reads (`fotoPertenceAoProduto`),
    // using the same bucket upload rather than a second one.
    const path = (row.fotos as string[])[0]!;
    expect(photoBelongsToProduct(path, ORG_ID, row.id as string)).toBe(true);

    expect(sonda.uploads).toHaveLength(1);
    expect(sonda.uploads[0]!.caminho).toBe(path);
    expect(sonda.uploads[0]!.bytes).toEqual(JPEG);
    expect(sonda.uploads[0]!.opcoes).toMatchObject({ contentType: "image/jpeg" });

    // Use `insert`, not upsert: a photo-folder `id` must not be overwritten by
    // `DO UPDATE` if a product with this code appears in a concurrent request.
    expect(insercoes.flat().map((l) => l.codigo)).toEqual(["IP15"]);
  });

  it("the URL is checked by the egress guard BEFORE downloading", async () => {
    const requested = servidorDeFotos({ [PHOTO_URL]: { corpo: JPEG } });
    vi.mocked(createClient).mockResolvedValue(supabaseWith("BRL", []) as never);
    const { POST } = await import("./route");

    await POST(await request(spreadsheetWithPhoto(`IP15,iPhone 15,5499,${PHOTO_URL}`)));

    expect(sonda.guardadas).toEqual([PHOTO_URL]);
    expect(requested).toEqual([PHOTO_URL]);
  });

  it("a row without a photo column uses today's shape — no `fotos` or `id`", async () => {
    servidorDeFotos();
    vi.mocked(createClient).mockResolvedValue(supabaseWith("BRL", []) as never);
    const { POST } = await import("./route");

    await POST(await request(csv("IP15,iPhone 15,5499,00")));

    const row = upserts.flat().find((l) => l.codigo === "IP15")!;
    expect(row).not.toHaveProperty("fotos");
    expect(row).not.toHaveProperty("id");
    expect(sonda.uploads).toEqual([]);
  });

  it("a photo that cannot be downloaded rejects only that row with a reason; the rest are imported", async () => {
    servidorDeFotos({ [PHOTO_URL]: { status: 404 } });
    vi.mocked(createClient).mockResolvedValue(supabaseWith("BRL", []) as never);
    const { POST } = await import("./route");

    const res = await POST(
      await request(
        new File(
          [
            `codigo,nome,preco,foto\nIP15,iPhone 15,5499,${PHOTO_URL}\nPERF,212 VIP,449.90,\n`,
          ],
          "catalogo.csv",
          { type: "text/csv" },
        ),
      ),
    );
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.data).toMatchObject({ criados: 1, atualizados: 0 });
    expect(body.data.erros).toEqual([
      { linha: 2, motivo: `I couldn't download the photo (HTTP 404): ${PHOTO_URL}` },
    ]);
    // The rejected row never reaches the database, and nothing remains in the bucket.
    expect(upserts.flat().map((l) => l.codigo)).toEqual(["PERF"]);
    expect(sonda.uploads).toEqual([]);
  });

  it.each(["conexao", "prazo", "redirecionamento"] as const)(
    "a %s failure after the headers rejects the row and lets the next one through",
    async (failure) => {
      vi.mocked(createClient).mockResolvedValue(supabaseWith("BRL", []) as never);
      const secondPhoto = PHOTO_URL + "?foto=2";
      let chunks = 0;
      vi.stubGlobal("fetch", async (url: string) => {
        if (url === PHOTO_URL) return new Response(bodyFrom(JPEG), { status: 200 });
        if (failure === "redirecionamento") {
          return new Response(null, { status: 302, headers: { location: "http://[" } });
        }
        // The headers arrived; only reading the body reveals the interruption.
        const body = new ReadableStream<Uint8Array>({
          pull(controller) {
            if (chunks++ === 0) controller.enqueue(JPEG);
            else controller.error(failure === "prazo"
              ? new DOMException("tempo esgotado", "AbortError")
              : new TypeError("conexão interrompida"));
          },
        });
        return new Response(body, { status: 200 });
      });
      const { POST } = await import("./route");

      const response = await POST(await request(spreadsheetWithPhoto(
        "RUIM,Carro incompleto,100.00," + PHOTO_URL + "|" + secondPhoto +
        "\nBOA,Carro sem foto,200.00,",
      )));
      const body = await response.json();

      expect(response.status).toBe(200);
      expect(body.data).toMatchObject({ criados: 1, atualizados: 0, total_linhas: 2 });
      expect(body.data.erros).toEqual([{
        linha: 2,
        motivo: expect.stringContaining(secondPhoto),
      }]);
      expect(upserts.flat().map((row) => row.codigo)).toEqual(["BOA"]);
      expect(sonda.guardadas).toEqual([PHOTO_URL, secondPhoto]);
      expect(chunks).toBe(failure === "redirecionamento" ? 0 : 2);
      // The first photo for the rejected row was already uploaded; remove the entire partial set.
      expect(sonda.uploads).toHaveLength(1);
      expect(sonda.removidos.flat()).toEqual(sonda.uploads.map((photo) => photo.caminho));
    },
  );

  it("a link returning HTML does not become a catalog photo", async () => {
    servidorDeFotos({
      [PHOTO_URL]: { corpo: new TextEncoder().encode("<html>página</html>"), tipo: "text/html" },
    });
    vi.mocked(createClient).mockResolvedValue(supabaseWith("BRL", []) as never);
    const { POST } = await import("./route");

    const res = await POST(await request(spreadsheetWithPhoto(`IP15,iPhone 15,5499,${PHOTO_URL}`)));
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.data.erros).toEqual([
      { linha: 2, motivo: `the address didn't return a JPG or PNG photo: ${PHOTO_URL}` },
    ]);
    expect(upserts.flat()).toEqual([]);
    expect(sonda.uploads).toEqual([]);
  });

  it("a body without content-length stops reading after 5 MB and rejects the row", async () => {
    const MEGA = 1024 * 1024;
    let servidos = 0;
    let cancelado = false;
    vi.stubGlobal("fetch", async () => {
      const body = new ReadableStream<Uint8Array>({
        pull(controller) {
          if (servidos >= 20) return controller.close();
          const chunk = new Uint8Array(MEGA);
          if (servidos === 0) chunk.set(JPEG);
          servidos += 1;
          controller.enqueue(chunk);
        },
        cancel() {
          cancelado = true;
        },
      });
      return new Response(body, { status: 200, headers: { "content-type": "image/jpeg" } });
    });
    vi.mocked(createClient).mockResolvedValue(supabaseWith("BRL", []) as never);
    const { POST } = await import("./route");

    const res = await POST(await request(spreadsheetWithPhoto(`IP15,iPhone 15,5499,${PHOTO_URL}`)));
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.data.erros).toEqual([
      { linha: 2, motivo: `the photo is over 5 MB: ${PHOTO_URL}` },
    ]);
    expect(cancelado).toBe(true);
    // Six chunks are enough to exceed the limit; the extra amount comes from stream prefetch.
    expect(servidos).toBeLessThan(10);
    expect(upserts.flat()).toEqual([]);
    expect(sonda.uploads).toEqual([]);
  });

  it("existing product: uses its ID for the folder and removes old photos from the bucket", async () => {
    const oldId = idDe("AND-01");
    const oldPhoto = `${ORG_ID}/${oldId}/11111111-1111-4111-8111-111111111111.jpg`;
    servidorDeFotos({ [PHOTO_URL]: { corpo: JPEG } });
    vi.mocked(createClient).mockResolvedValue(
      supabaseWith("BRL", ["AND-01"], { fotosPorCodigo: { "AND-01": [oldPhoto] } }) as never,
    );
    const { POST } = await import("./route");

    await POST(await request(spreadsheetWithPhoto(`AND-01,Galaxy S24,3999,${PHOTO_URL}`)));

    const row = upserts.flat().find((l) => l.codigo === "AND-01")!;
    // An existing product does NOT get an `id` in its row shape (do not overwrite its key).
    expect(row).not.toHaveProperty("id");
    const path = (row.fotos as string[])[0]!;
    expect(photoBelongsToProduct(path, ORG_ID, oldId)).toBe(true);
    expect(insercoes).toEqual([]);
    // The photo replaced by the spreadsheet is not left orphaned in the bucket.
    expect(sonda.removidos).toEqual([[oldPhoto]]);
  });

  it("follows redirects and reruns the guard for the new address", async () => {
    const destino = "https://169.254.169.254/latest/meta-data";
    const requested: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => {
      requested.push(url);
      if (url === PHOTO_URL) {
        return new Response(null, { status: 302, headers: { location: destino } });
      }
      return new Response(bodyFrom(JPEG), { status: 200, headers: { "content-type": "image/jpeg" } });
    });
    vi.mocked(createClient).mockResolvedValue(supabaseWith("BRL", []) as never);
    const { POST } = await import("./route");

    await POST(await request(spreadsheetWithPhoto(`IP15,iPhone 15,5499,${PHOTO_URL}`)));

    expect(sonda.guardadas).toEqual([PHOTO_URL, destino]);
    expect(requested).toEqual([PHOTO_URL, destino]);
  });

  it("GET returns a template with the photo column that the importer can read", async () => {
    const { GET } = await import("./route");

    const text = (await (await GET()).text()).replace("\ufeff", "");

    expect(text.split("\n")[0]).toBe("codigo,nome,marca,categoria,preco,custo,estoque,descricao,foto");
    const parsed = readSpreadsheet(text);
    if ("erro" in parsed) throw new Error(`o modelo devolvido não é lido pelo importador: ${parsed.erro}`);
    // Template rows have an EMPTY photo column: importing the template as-is
    // downloads nothing and rejects no rows.
    expect(parsed.produtos).toHaveLength(2);
    for (const product of parsed.produtos) expect(product).not.toHaveProperty("fotos");
    expect(text).not.toMatch(/https?:\/\//);
    // The template's description column is DESCRIPTION, not a second name.
    expect(parsed.produtos.map((p) => [p.nome, p.descricao])).toEqual([
      ["iPhone 15 128GB", "Tela de 6,1 polegadas, 128 GB"],
      ["212 VIP Men 100ml", undefined],
    ]);
  });
});

describe("POST /api/v1/products/import — spreadsheet descriptions", () => {
  function spreadsheet(conteudo: string): File {
    return new File([conteudo], "catalogo.csv", { type: "text/csv" });
  }

  it("a non-empty cell writes the description separately, scoped to the organization; upsert does not include it", async () => {
    vi.mocked(createClient).mockResolvedValue(supabaseWith("BRL", ["AND-01"]) as never);
    const { POST } = await import("./route");

    const res = await POST(
      await request(spreadsheet("codigo,nome,descricao,preco\nIP15,iPhone 15,Tela de 6 polegadas,5499\nAND-01,Galaxy S24,,3999\n")),
    );
    const body = (await res.json()) as { data: { descricoes: number } };

    expect(upserts.flat().every((l) => !("descricao" in l))).toBe(true);
    expect(atualizacoes).toEqual([
      {
        valores: { descricao: "Tela de 6 polegadas" },
        filtros: [
          ["organization_id", ORG_ID],
          ["codigo", "IP15"],
        ],
      },
    ]);
    expect(body.data.descricoes).toBe(1);
  });

  it("a spreadsheet without a description column does not change anyone's description", async () => {
    vi.mocked(createClient).mockResolvedValue(supabaseWith("BRL", ["AND-01"]) as never);
    const { POST } = await import("./route");

    await POST(await request(csv("AND-01,Galaxy S24,3999")));

    expect(upserts.flat()).toHaveLength(1);
    expect(atualizacoes).toEqual([]);
  });
});
vi.mock("@/lib/impersonate/support", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/impersonate/support")>(),
  requireSupportWrite: vi.fn(async () => null),
  authenticatedSessionId: vi.fn(async () => "f2200000-0000-4000-8000-000000000099"),
}));
