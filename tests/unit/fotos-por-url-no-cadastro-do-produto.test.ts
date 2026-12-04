import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { POST } from "@/app/api/v1/products/route";
import { requireRole } from "@/lib/auth/require-role";
import { assertUrlDeMidiaSegura } from "@/lib/messaging/media/url-de-midia-externa";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));
vi.mock("@/lib/catalogo/moeda-da-org", () => ({ organizationCurrency: vi.fn(async () => "BRL") }));
vi.mock("@/lib/messaging/media/url-de-midia-externa", () => ({
  assertUrlDeMidiaSegura: vi.fn(async () => undefined),
}));

const ORG = "22222222-2222-4222-8222-222222222222";
const USER = "11111111-1111-4111-8111-111111111111";
const URLLocal = "https://cdn.loja.test/carro/frente.jpg";
const URL_B = "https://cdn.loja.test/carro/painel.jpg";


const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);

let insertions: Array<Record<string, unknown>> = [];
let uploads: Array<{ caminho: string; bytes: Uint8Array; contentType?: string }> = [];
let removed: string[] = [];

function query(resolve: () => { data: unknown; error: unknown }) {
  const elo: Record<string, unknown> = {};
  elo.eq = () => elo;
  elo.neq = () => elo;
  elo.or = () => elo;
  elo.order = () => elo;
  elo.limit = () => elo;
  elo.maybeSingle = async () => resolve();
  elo.single = async () => resolve();
  elo.select = () => elo;
  return elo;
}

function buildWorld() {
  insertions = [];
  uploads = [];
  removed = [];

  vi.mocked(requireRole).mockImplementation(
    async () =>
      ({
        ok: true,
        user: { id: USER, idioma: "pt-BR" },
        org: { orgId: ORG, name: "Store", role: "manager" },
      }) as never,
  );

  const from = () => ({
    insert: (row: Record<string, unknown>) => {
      insertions.push(row);
      return query(() => ({ data: { ...row, id: row.id }, error: null }));
    },
    select: () => query(() => ({ data: null, error: null })),
  });
  vi.mocked(createClient).mockResolvedValue({ from } as never);

  vi.mocked(createAdminClient).mockReturnValue({
    storage: {
      from: () => ({
        upload: async (path: string, bytes: Uint8Array, opts?: { contentType?: string }) => {
          uploads.push({ caminho: path, bytes, contentType: opts?.contentType });
          return { error: null };
        },
        remove: async (paths: string[]) => {
          removed.push(...paths);
          return { error: null };
        },
      }),
    },
  } as never);
}

function body(json: unknown): NextRequest {
  return new NextRequest("http://localhost/api/v1/products", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(json),
  });
}

const productNew = { codigo: "CARRO-2", nome: "VW Gol 2020", preco_cents: 5190000 };

describe("#3587 — spreadsheet download is the same as the API", () => {
  beforeEach(() => {
    buildWorld();
    vi.mocked(assertUrlDeMidiaSegura).mockClear();
  });

  it("POST downloads the URLs, uploads the files and writes the paths in order", async () => {
    const requests: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL) => {
        requests.push(String(url));
        return new Response(JPEG, { status: 200 });
      }),
    );

    const answer = await POST(body({ ...productNew, fotos: [URLLocal, URL_B] }));
    vi.unstubAllGlobals();

    expect(answer.status).toBe(201);
    expect(requests).toEqual([URLLocal, URL_B]);

    expect(vi.mocked(assertUrlDeMidiaSegura).mock.calls.map((c) => c[0])).toEqual([URLLocal, URL_B]);
    expect(uploads).toHaveLength(2);
    expect(uploads.every((u) => u.contentType === "image/jpeg")).toBe(true);

    const recorded = insertions[0]!;

    expect(recorded.fotos).toEqual(uploads.map((u) => u.caminho));
    expect((recorded.fotos as string[]).every((c) => c.startsWith(`${ORG}/${recorded.id as string}/`))).toBe(true);
  });

  it("interrupted body returns 422 and clears the first photo without creating product", async () => {
    vi.stubGlobal("fetch", async (url: string | URL) => {
      if (String(url) !== URL_B) return new Response(JPEG, { status: 200 });
      return new Response(new ReadableStream<Uint8Array>({
        start(controller) { controller.error(new TypeError("conexão interrompida")); },
      }), { status: 200 });
    });

    try {
      const answer = await POST(body({ ...productNew, fotos: [URLLocal, URL_B] }));
      const json = await answer.json();

      expect(answer.status).toBe(422);
      expect(json.error.message).toContain(URL_B);
      expect(insertions).toHaveLength(0);
      expect(uploads).toHaveLength(1);
      expect(removed).toEqual([uploads[0]!.caminho]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("a photo that doesn't download takes down the entire record and clears what has already been uploaded", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL) =>
        String(url) === URL_B ? new Response("", { status: 404 }) : new Response(JPEG, { status: 200 }),
      ),
    );

    const answer = await POST(body({ ...productNew, fotos: [URLLocal, URL_B] }));
    vi.unstubAllGlobals();
    const json = (await answer.json()) as { error: { message: string } };

    expect(answer.status).toBe(422);
    expect(json.error.message).toContain("HTTP 404");

    expect(insertions).toHaveLength(0);
    expect(uploads).toHaveLength(1);
    expect(removed).toEqual([uploads[0]!.caminho]);
  });
});
