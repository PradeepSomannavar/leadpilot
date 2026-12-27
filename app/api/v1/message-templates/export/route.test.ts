import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const h = vi.hoisted(() => ({
  guard: vi.fn(),
  audit: vi.fn(),
  from: vi.fn(),
}));

vi.mock("@/lib/auth/require-role", () => ({ requireRole: h.guard }));
vi.mock("@/lib/audit", () => ({ audit: h.audit }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ from: h.from }) }));

import { GET } from "@/app/api/v1/message-templates/exportar/route";
import { BLUEPRINT_ITEM_CAP } from "@/lib/templates/blueprint";

const ORG = "c7d40000-0000-4000-8000-000000000001";
const USER = "c7d40000-0000-4000-8000-000000000002";

type Row = Record<string, unknown>;

function queryBuilder(result: { data?: unknown; count?: number | null; error?: unknown }) {
  const filters: Record<string, unknown> = {};
  const orders: string[] = [];
  let columns = "";
  let limit: number | null = null;

  const q = {
    select(cols: string) {
      columns = cols;
      return q;
    },
    eq(column: string, value: unknown) {
      filters[column] = value;
      return q;
    },
    is(column: string, value: unknown) {
      filters[column] = value;
      return q;
    },
    order(column: string) {
      orders.push(column);
      return q;
    },
    limit(value: number) {
      limit = value;
      return q;
    },
    then<T>(resolve: (value: unknown) => T) {
      return Promise.resolve(result).then(resolve);
    },
  };

  return {
    q,
    filtros: filters,
    ordens: orders,
    colunas: () => columns,
    limite: () => limit,
  };
}

function request(): NextRequest {
  return new NextRequest("http://localhost/api/v1/message-templates/exportar");
}

beforeEach(() => {
  vi.clearAllMocks();
  h.guard.mockResolvedValue({
    ok: true,
    user: { id: USER, idioma: "pt-BR" },
    org: { orgId: ORG, role: "manager" },
  });
  h.audit.mockResolvedValue(undefined);
});

describe("GET /message-templates/exportar", () => {
  it("reads only the shared ones of the active organization", async () => {
    const c = queryBuilder({ data: [], error: null });
    h.from.mockReturnValue(c.q);

    await GET(request());

    expect(h.from).toHaveBeenCalledWith("message_templates");
    expect(c.filtros).toEqual({ organization_id: ORG, owner_user_id: null });
    expect(c.colunas()).toContain("title");
    expect(c.colunas()).toContain("media");
  });

  it("builds the versioned envelope in the screen's order", async () => {
    const rows: Row[] = [
      {
        title: "Boas-vindas",
        body: "Olá! Como podemos ajudar?",
        shortcut: "bv",
        show_in_toolbar: true,
        media: [],
      },
      {
        title: "Price",
        body: "Nosso valor é...",
        shortcut: null,
        show_in_toolbar: false,
        media: [],
      },
    ];
    const c = queryBuilder({ data: rows, error: null });
    h.from.mockReturnValue(c.q);

    const res = await GET(request());
    expect(res.status).toBe(200);

    const body = await res.json();
    expect(body.formato).toBe("respostas-rapidas.blueprint");
    expect(body.versao).toBe(1);
    expect(body.tipo).toBe("respostas_rapidas");
    expect(typeof body.gerado_em).toBe("string");
    expect(body.itens.map((item: Row) => item.titulo)).toEqual(["Boas-vindas", "Price"]);
    // No id, owner or source stamp inside the item.
    expect(Object.keys(body.itens[0]).sort()).toEqual(
      ["atalho", "corpo", "mostrar_na_barra", "titulo"].sort(),
    );
    // The list order is the array's; no `ordem` number from the source leaks.
    expect(c.ordens[0]).toBe("sort_order");
  });

  it("media doesn't travel, and how much was left out goes in the header and the audit", async () => {
    const rows: Row[] = [
      {
        title: "Com foto",
        body: "segue",
        shortcut: "ft",
        show_in_toolbar: true,
        media: [
          {
            storage_path: `${ORG}/templates/t1/a.jpg`,
            media_mime: "image/jpeg",
            media_size_bytes: 10,
          },
          {
            storage_path: `${ORG}/templates/t1/b.jpg`,
            media_mime: "image/jpeg",
            media_size_bytes: 20,
          },
        ],
      },
    ];
    const c = queryBuilder({ data: rows, error: null });
    h.from.mockReturnValue(c.q);

    const res = await GET(request());
    expect(res.headers.get("X-Blueprint-Midias-Nao-Exportadas")).toBe("2");

    const text = await res.text();
    // The bucket path belongs to the source organization: it can't show up.
    expect(text).not.toContain("storage_path");
    expect(text).not.toContain("whatsapp-media");
    expect(JSON.parse(text).itens[0]).not.toHaveProperty("midias");

    expect(h.audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "template.exported",
        organizationId: ORG,
        metadata: expect.objectContaining({ total: 1, midias_nao_exportadas: 2 }),
      }),
    );
  });

  it("the audit counts what left, without storing title or body", async () => {
    const rows: Row[] = [
      {
        title: "Script confidencial",
        body: "texto interno",
        shortcut: null,
        show_in_toolbar: true,
        media: [],
      },
    ];
    const c = queryBuilder({ data: rows, error: null });
    h.from.mockReturnValue(c.q);

    await GET(request());

    const recorded = JSON.stringify(h.audit.mock.calls[0]?.[0]);
    expect(recorded).not.toContain("Script confidencial");
    expect(recorded).not.toContain("texto interno");
    // The same `resourceType` as the neighboring quick-reply routes (singular):
    // whoever filters the audit by resource finds the export along with the rest.
    expect(h.audit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "template.exported", resourceType: "message_template" }),
    );
  });

  it("above the import ceiling it refuses with 409 stating the limit, and generates no file", async () => {
    const rows: Row[] = Array.from({ length: BLUEPRINT_ITEM_CAP + 1 }, (_, i) => ({
      title: `R${i}`,
      body: "x",
      shortcut: null,
      show_in_toolbar: true,
      media: [],
    }));
    const c = queryBuilder({ data: rows, error: null });
    h.from.mockReturnValue(c.q);

    const res = await GET(request());

    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.error.code).toBe("state_conflict");
    expect(body.error.message).toContain(String(BLUEPRINT_ITEM_CAP));
    expect(res.headers.get("Content-Disposition")).toBeNull();
    expect(h.audit).not.toHaveBeenCalled();
    // The read stops at ceiling + 1: enough to know it overflowed.
    expect(c.limite()).toBe(BLUEPRINT_ITEM_CAP + 1);
  });

  it("exactly at the ceiling it exports: the limit is inclusive, as in the import", async () => {
    const rows: Row[] = Array.from({ length: BLUEPRINT_ITEM_CAP }, (_, i) => ({
      title: `R${i}`,
      body: "x",
      shortcut: null,
      show_in_toolbar: true,
      media: [],
    }));
    h.from.mockReturnValue(queryBuilder({ data: rows, error: null }).q);

    const res = await GET(request());

    expect(res.status).toBe(200);
    expect((await res.json()).itens).toHaveLength(BLUEPRINT_ITEM_CAP);
  });

  it("leaves as a download with the resource name and no cache", async () => {
    const c = queryBuilder({
      data: [{ title: "a", body: "b", shortcut: null, show_in_toolbar: true, media: [] }],
      error: null,
    });
    h.from.mockReturnValue(c.q);

    const res = await GET(request());

    expect(res.headers.get("Content-Type")).toBe("application/json; charset=utf-8");
    expect(res.headers.get("Content-Disposition")).toMatch(
      /^attachment; filename="respostas-rapidas-\d{4}-\d{2}-\d{2}\.json"$/,
    );
    expect(res.headers.get("Cache-Control")).toBe("no-store");
  });

  it("an organization without shared replies responds 409 and writes no export audit", async () => {
    const c = queryBuilder({ data: [], error: null });
    h.from.mockReturnValue(c.q);

    const res = await GET(request());

    expect(res.status).toBe(409);
    expect((await res.json()).error.code).toBe("state_conflict");
    expect(h.audit).not.toHaveBeenCalled();
  });

  it("propagates the requireRole refusal without touching the database", async () => {
    h.guard.mockResolvedValue({
      ok: false,
      response: new Response(JSON.stringify({ error: { code: "forbidden_role" } }), {
        status: 403,
      }),
    });

    const res = await GET(request());

    expect(res.status).toBe(403);
    expect(h.from).not.toHaveBeenCalled();
  });
});
