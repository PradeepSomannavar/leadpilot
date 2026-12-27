import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import type { AuthUser } from "@/lib/auth/types";
import { createClient } from "@/lib/supabase/server";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));

const ORG_ID = "22222222-2222-4222-8222-222222222222";
const USER_ID = "11111111-1111-4111-8111-111111111111";

function user(role: "viewer" | "manager"): AuthUser {
  return {
    id: USER_ID,
    email: "a@example.com",
    full_name: null,
    avatar_url: null,
    is_platform_admin: false,
    idioma: "en",
    organizations: [{ organization_id: ORG_ID, organization_name: "Org", role }],
  } as AuthUser;
}

function authorizeAs(role: "viewer" | "manager"): void {
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: user(role),
    org: { orgId: ORG_ID, name: "Org", role },
  } as never);
}

function denied(): void {
  vi.mocked(requireRole).mockResolvedValue({
    ok: false,
    response: fail("forbidden_role", "Papel insuficiente.", 403, {}),
  } as never);
}

/** Minimal query builder: records `.eq()` calls and resolves to the supplied result. */
function fakeSupabase(result: { data: unknown; error: { code?: string } | null }) {
  const filters: Array<{ coluna: string; valor: unknown }> = [];
  const builder: Record<string, unknown> = {
    select: () => builder,
    order: () => builder,
    limit: () => Promise.resolve(result),
    eq: (column: string, value: unknown) => {
      filters.push({ coluna: column, valor: value });
      return builder;
    },
    insert: () => builder,
    single: () => Promise.resolve(result),
    maybeSingle: () => Promise.resolve({ data: null, error: null }),
  };
  return { filtros: filters, client: { from: () => builder } };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("GET /api/v1/honorarios/contratos", () => {
  it("authenticated viewer → 200 with the list", async () => {
    authorizeAs("viewer");
    const { client } = fakeSupabase({ data: [{ id: "c1", fee_model: "fixed" }], error: null });
    vi.mocked(createClient).mockResolvedValue(client as never);

    const { GET } = await import("./route");
    const res = await GET(new NextRequest("http://localhost/api/v1/honorarios/contratos"));

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data).toEqual([{ id: "c1", fee_model: "fixed" }]);
  });

  it("insufficient role → forwards the 403 from requireRole", async () => {
    denied();
    const { GET } = await import("./route");
    const res = await GET(new NextRequest("http://localhost/api/v1/honorarios/contratos"));
    expect(res.status).toBe(403);
  });

  it("module not installed (42P01) → 409 with a clear message, not 500", async () => {
    authorizeAs("viewer");
    const { client } = fakeSupabase({ data: null, error: { code: "42P01" } });
    vi.mocked(createClient).mockResolvedValue(client as never);

    const { GET } = await import("./route");
    const res = await GET(new NextRequest("http://localhost/api/v1/honorarios/contratos"));

    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.error.code).toBe("module_not_installed");
    expect(body.error.message).toMatch(/The fees module isn't installed on this installation\./);
  });
});

describe("POST /api/v1/honorarios/contratos", () => {
  function postReq(body: unknown): NextRequest {
    return new NextRequest("http://localhost/api/v1/honorarios/contratos", {
      method: "POST",
      body: JSON.stringify(body),
      headers: { "content-type": "application/json" },
    });
  }

  it("lets a manager create a fixed-fee agreement", async () => {
    authorizeAs("manager");
    const { client } = fakeSupabase({
      data: { id: "c1", fee_model: "fixed", fixed_amount_cents: 500000 },
      error: null,
    });
    vi.mocked(createClient).mockResolvedValue(client as never);

    const { POST } = await import("./route");
    const res = await POST(postReq({ modelo: "fixo", valor_fixo_cents: 500000 }));

    expect(res.status).toBe(200);
  });

  it("does NOT let a viewer create an agreement — writes require manager+", async () => {
    denied();
    const { POST } = await import("./route");
    const res = await POST(postReq({ modelo: "fixo", valor_fixo_cents: 500000 }));
    expect(res.status).toBe(403);
  });

  it("success fee without a percentage → 422 before hitting the database", async () => {
    authorizeAs("manager");
    const { client } = fakeSupabase({ data: null, error: null });
    vi.mocked(createClient).mockResolvedValue(client as never);

    const { POST } = await import("./route");
    const res = await POST(postReq({ modelo: "exito" }));

    expect(res.status).toBe(422);
  });
  it("lead from another organization → 422 without saving the agreement", async () => {
    authorizeAs("manager");
    const { client, filtros: filters } = fakeSupabase({ data: { id: "c1" }, error: null });
    const from = vi.fn(client.from);
    vi.mocked(createClient).mockResolvedValue({ from } as never);

    const { POST } = await import("./route");
    const res = await POST(
      postReq({
        modelo: "fixo",
        valor_fixo_cents: 500000,
        lead_id: "99999999-9999-4999-8999-999999999999",
      }),
    );

    expect(res.status).toBe(422);
    expect(filters).toContainEqual({ coluna: "organization_id", valor: ORG_ID });
    expect(from).not.toHaveBeenCalledWith("fee_contracts");
  });
});
