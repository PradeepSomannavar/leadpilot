import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const deps = vi.hoisted(() => ({
  role: vi.fn(),
  support: vi.fn(),
  audit: vi.fn(),
  admin: vi.fn(),
}));

vi.mock("@/lib/auth/require-role", () => ({ requireRole: deps.role }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: deps.support }));
vi.mock("@/lib/audit", () => ({ audit: deps.audit }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: deps.admin }));

import { DELETE, GET, PUT } from "@/app/api/v1/ai/mapas/route";
import { POST as TESTAR } from "@/app/api/v1/ai/mapas/testar/route";

const ORG = "11111111-1111-4111-8111-111111111111";
const EU = "22222222-2222-4222-8222-222222222222";
const API_KEY = "AIzaSyTESTE_chave-de-mapas-0123456789";

/** Fake database: one row (or none) in `map_provider_credentials`. */
function fakeDb(options: { linha?: { api_key_last4: string } | null; cifra?: boolean } = {}) {
  let row: Record<string, unknown> | null = options.linha
    ? { ...options.linha, api_key_encrypted: "\\xcifrada", updated_at: "2026-09-28T00:00:00Z" }
    : null;
  const upserts: Record<string, unknown>[] = [];
  const admin = {
    upserts,
    rpc: vi.fn(async (name: string, args: Record<string, string>) => {
      if (name === "fn_encrypt_oauth") return options.cifra === false ? { data: null, error: { message: "sem GUC" } } : { data: `\\xENC(${(args.plaintext ?? "").length})`, error: null };
      if (name === "fn_decrypt_oauth") return { data: API_KEY, error: null };
      return { data: null, error: null };
    }),
    from(table: string) {
      if (table === "organizations") {
        const q = { select: () => q, eq: () => q, maybeSingle: async () => ({ data: { locale: "es" }, error: null }) };
        return q;
      }
      let shouldDelete = false;
      const q = {
        select: () => q,
        eq: () => q,
        maybeSingle: async () => ({ data: row, error: null }),
        upsert: async (v: Record<string, unknown>) => {
          upserts.push(v);
          row = { ...v, updated_at: "2026-09-28T01:00:00Z" };
          return { error: null };
        },
        delete: () => {
          shouldDelete = true;
          return q;
        },
        then: (ok: (r: unknown) => unknown) => {
          const existed = row ? [{ id: "x" }] : [];
          if (shouldDelete) row = null;
          return ok({ data: existed, error: null });
        },
      };
      return q;
    },
  };
  return admin;
}

const put = (body: unknown) =>
  new Request("http://localhost/api/v1/ai/mapas", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const testRequest = (body: unknown) =>
  new Request("http://localhost/api/v1/ai/mapas/testar", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

beforeEach(() => {
  vi.clearAllMocks();
  deps.support.mockResolvedValue(null);
  deps.role.mockResolvedValue({ ok: true, user: { id: EU, idioma: "pt-BR" }, org: { orgId: ORG } });
});
afterEach(() => vi.restoreAllMocks());

describe("GET — the state, never the key", () => {
  it("without a key and with a key: only configured and the last 4", async () => {
    deps.admin.mockReturnValue(fakeDb());
    expect((await (await GET()).json()).data).toMatchObject({ configurada: false, ultimos4: null });

    deps.admin.mockReturnValue(fakeDb({ linha: { api_key_last4: "6789" } }));
    const body = JSON.stringify(await (await GET()).json());
    expect(JSON.parse(body).data).toMatchObject({ configurada: true, ultimos4: "6789" });
    expect(body).not.toContain("cifrada");
  });
});

describe("PUT — save", () => {
  it("⭐ saves ENCRYPTED, with the last 4; the key doesn't appear in the database, the response, or the audit", async () => {
    const admin = fakeDb();
    deps.admin.mockReturnValue(admin);
    const res = await PUT(put({ api_key: API_KEY }) as never);
    expect(res.status).toBe(200);
    const body = JSON.stringify(await res.json());

    expect(admin.upserts).toHaveLength(1);
    expect(admin.upserts[0]).toMatchObject({ organization_id: ORG, provider: "google_maps", api_key_last4: "6789", updated_by: EU });
    expect(JSON.stringify(admin.upserts[0])).not.toContain(API_KEY);
    expect(body).not.toContain(API_KEY);
    expect(deps.audit).toHaveBeenCalledWith(expect.objectContaining({ action: "ai.maps_credential_saved", organizationId: ORG }));
    expect(JSON.stringify(deps.audit.mock.calls)).not.toContain(API_KEY);
  });

  it("rejects what doesn't look like a key, without saving", async () => {
    const admin = fakeDb();
    deps.admin.mockReturnValue(admin);
    for (const api_key of ["curta", "tem espaço no meio da chave AIza1234", "x".repeat(201)]) {
      expect((await PUT(put({ api_key }) as never)).status).toBe(422);
    }
    expect((await PUT(put({ api_key: API_KEY, extra: 1 }) as never)).status).toBe(422);
    expect(admin.upserts).toHaveLength(0);
  });

  it("without encryption, it doesn't save plaintext", async () => {
    const admin = fakeDb({ cifra: false });
    deps.admin.mockReturnValue(admin);
    expect((await PUT(put({ api_key: API_KEY }) as never)).status).toBe(500);
    expect(admin.upserts).toHaveLength(0);
    expect(deps.audit).not.toHaveBeenCalled();
  });

  it("role and temporary support block before any effect", async () => {
    const admin = fakeDb();
    deps.admin.mockReturnValue(admin);
    deps.role.mockResolvedValueOnce({ ok: false, response: new Response(null, { status: 403 }) });
    expect((await PUT(put({ api_key: API_KEY }) as never)).status).toBe(403);
    expect(deps.role).toHaveBeenCalledWith("admin", expect.anything());

    deps.support.mockResolvedValueOnce(new Response(null, { status: 423 }));
    expect((await PUT(put({ api_key: API_KEY }) as never)).status).toBe(423);
    expect(admin.upserts).toHaveLength(0);
  });
});

describe("DELETE — remove", () => {
  it("removes and audits; without a key, it doesn't audit a removal that didn't happen", async () => {
    deps.admin.mockReturnValue(fakeDb({ linha: { api_key_last4: "6789" } }));
    expect((await (await DELETE()).json()).data).toMatchObject({ configurada: false, removida: true });
    expect(deps.audit).toHaveBeenCalledWith(expect.objectContaining({ action: "ai.maps_credential_removed" }));

    deps.audit.mockClear();
    deps.admin.mockReturnValue(fakeDb());
    expect((await (await DELETE()).json()).data).toMatchObject({ removida: false });
    expect(deps.audit).not.toHaveBeenCalled();
  });
});

describe("POST /testar — the Test button", () => {
  it("⭐ tests the pasted key BEFORE saving, and says the test point's address", async () => {
    deps.admin.mockReturnValue(fakeDb());
    const f = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          status: "OK",
          results: [{ address_components: [{ long_name: "São Paulo", types: ["locality"] }, { long_name: "São Paulo", types: ["administrative_area_level_1"] }] }],
        }),
        { status: 200 },
      ),
    );
    const res = await TESTAR(testRequest({ api_key: API_KEY }) as never);
    const body = await res.json();
    expect(body.data).toEqual({ ok: true, endereco: "São Paulo" });
    const url = new URL(String(f.mock.calls[0]![0]));
    expect(url.searchParams.get("key")).toBe(API_KEY);
    expect(url.searchParams.get("language")).toBe("en");
    expect(JSON.stringify(body)).not.toContain(API_KEY);
  });

  it("without a pasted key, it uses the saved one; with none, it asks for one", async () => {
    deps.admin.mockReturnValue(fakeDb());
    expect((await TESTAR(testRequest({}) as never)).status).toBe(422);

    deps.admin.mockReturnValue(fakeDb({ linha: { api_key_last4: "6789" } }));
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ status: "REQUEST_DENIED", error_message: "This API is not activated on your API project." }), { status: 200 }),
    );
    const body = await (await TESTAR(testRequest({}) as never)).json();
    expect(body.data).toMatchObject({ ok: false, motivo: "api_desativada" });
  });

  it("only admin tests — the test spends the organization's key quota", async () => {
    deps.admin.mockReturnValue(fakeDb());
    deps.role.mockResolvedValueOnce({ ok: false, response: new Response(null, { status: 403 }) });
    expect((await TESTAR(testRequest({ api_key: API_KEY }) as never)).status).toBe(403);
    expect(deps.role).toHaveBeenCalledWith("admin", expect.anything());
  });
});
