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
const CONTRACT_ID = "55555555-5555-4555-8555-555555555555";
const params = { params: Promise.resolve({ id: CONTRACT_ID }) };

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

function fakeSupabase(
  result: { data: unknown; error: { code?: string } | null },
  currency = "BRL",
) {
  const builderFor = (table: string): Record<string, unknown> => {
    const builder: Record<string, unknown> = {
      select: () => builder,
      order: () => Promise.resolve(result),
      eq: () => builder,
      insert: () => builder,
      single: () => Promise.resolve(result),
      maybeSingle: () =>
        Promise.resolve(
          table === "organizations" ? { data: { currency: currency }, error: null } : result,
        ),
    };
    return builder;
  };
  return { from: (table: string) => builderFor(table) };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("GET /api/v1/honorarios/contratos/[id]/parcelas", () => {
  it("lets a viewer see the contract's installments", async () => {
    authorizeAs("viewer");
    vi.mocked(createClient).mockResolvedValue(
      fakeSupabase({ data: [{ id: "p1", numero: 1 }], error: null }) as never,
    );

    const { GET } = await import("./route");
    const res = await GET(
      new NextRequest(`http://localhost/api/v1/honorarios/contratos/${CONTRACT_ID}/parcelas`),
      params,
    );

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data).toEqual([{ id: "p1", numero: 1 }]);
  });
});

describe("POST /api/v1/honorarios/contratos/[id]/parcelas", () => {
  function postReq(body: unknown): NextRequest {
    return new NextRequest(
      `http://localhost/api/v1/honorarios/contratos/${CONTRACT_ID}/parcelas`,
      { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } },
    );
  }

  it("lets a manager create a valid installment", async () => {
    authorizeAs("manager");
    vi.mocked(createClient).mockResolvedValue(
      fakeSupabase({ data: { id: "p1", numero: 1, status: "pendente" }, error: null }) as never,
    );

    const { POST } = await import("./route");
    const res = await POST(
      postReq({ numero: 1, vencimento: "2026-10-01", valor_cents: 50000 }),
      params,
    );

    expect(res.status).toBe(200);
  });

  it("does not let a viewer create installments", async () => {
    denied();
    const { POST } = await import("./route");
    const res = await POST(
      postReq({ numero: 1, vencimento: "2026-10-01", valor_cents: 50000 }),
      params,
    );
    expect(res.status).toBe(403);
  });

  it("duplicate installment number (23505) → readable 422", async () => {
    authorizeAs("manager");
    vi.mocked(createClient).mockResolvedValue(
      fakeSupabase({ data: null, error: { code: "23505" } }) as never,
    );

    const { POST } = await import("./route");
    const res = await POST(
      postReq({ numero: 1, vencimento: "2026-10-01", valor_cents: 50000 }),
      params,
    );

    expect(res.status).toBe(422);
  });

  it("contract from another organization (RLS denies with 42501) → 422, not 500", async () => {
    authorizeAs("manager");
    vi.mocked(createClient).mockResolvedValue(
      fakeSupabase({ data: null, error: { code: "42501" } }) as never,
    );

    const { POST } = await import("./route");
    const res = await POST(
      postReq({ numero: 1, vencimento: "2026-10-01", valor_cents: 50000 }),
      params,
    );

    expect(res.status).toBe(422);
  });
});
