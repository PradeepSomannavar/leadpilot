import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import type { AuthUser } from "@/lib/auth/types";
import { createClient } from "@/lib/supabase/server";
import { comIdempotencia } from "@/lib/api/idempotency";
import type * as Idempotencia from "@/lib/api/idempotency";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));
vi.mock("@/lib/api/idempotency", async (importOriginal) => {
  const real = await importOriginal<typeof Idempotencia>();
  return { ...real, comIdempotencia: vi.fn(real.comIdempotencia) };
});

const ORG_ID = "22222222-2222-4222-8222-222222222222";
const USER_ID = "11111111-1111-4111-8111-111111111111";
const INSTALLMENT_ID = "66666666-6666-4666-8666-666666666666";
const ACCOUNT_ID = "77777777-7777-4777-8777-777777777777";
const params = { params: Promise.resolve({ id: INSTALLMENT_ID }) };

function authorizeAsManager(): void {
  const user = {
    id: USER_ID,
    email: "a@example.com",
    full_name: null,
    avatar_url: null,
    is_platform_admin: false,
    idioma: "en",
    organizations: [{ organization_id: ORG_ID, organization_name: "Org", role: "manager" }],
  } as AuthUser;
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user,
    org: { orgId: ORG_ID, name: "Org", role: "manager" },
  } as never);
}

function denied(): void {
  vi.mocked(requireRole).mockResolvedValue({
    ok: false,
    response: fail("forbidden_role", "Papel insuficiente.", 403, {}),
  } as never);
}

function postReq(body: unknown, idempotencyKey?: string): NextRequest {
  return new NextRequest(`http://localhost/api/v1/honorarios/parcelas/${INSTALLMENT_ID}/pagar`, {
    method: "POST",
    body: JSON.stringify(body),
    headers: {
      "content-type": "application/json",
      ...(idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}),
    },
  });
}

const IDEMPOTENCY_KEY = "88888888-8888-4888-8888-888888888888";

/** Now there is a single entry point: `.rpc("fn_honorarios_parcela_pagar", ...)`. */
function fakeSupabase(result: { data?: unknown; error?: { message?: string; code?: string } | null }) {
  const rpc = vi.fn(() => Promise.resolve({ data: result.data ?? null, error: result.error ?? null }));
  return { rpc };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("POST /api/v1/honorarios/parcelas/[id]/pagar", () => {
  it("lets a manager pay a pending installment through the atomic RPC and returns its receipt", async () => {
    authorizeAsManager();
    const supabase = fakeSupabase({
      data: {
        id: INSTALLMENT_ID,
        contrato_id: "c1",
        numero: 1,
        valor_cents: 50000,
        status: "pago",
        financial_entry_id: "fe-1",
      },
    });
    vi.mocked(createClient).mockResolvedValue(supabase as never);

    const { POST } = await import("./route");
    const res = await POST(postReq({ account_id: ACCOUNT_ID }), params);

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data).toMatchObject({ status: "pago", financial_entry_id: "fe-1" });
    expect(supabase.rpc).toHaveBeenCalledWith("fn_honorarios_parcela_pagar", {
      p_org: ORG_ID,
      p_parcela: INSTALLMENT_ID,
      p_account_id: ACCOUNT_ID,
      p_account_plan_id: null,
    });
  });

  it("does not let viewers or agents pay — writes require manager+", async () => {
    denied();
    const { POST } = await import("./route");
    const res = await POST(postReq({ account_id: ACCOUNT_ID }), params);
    expect(res.status).toBe(403);
  });

  it("RPC role denial (honorarios_forbidden) → 403 even if requireRole allowed it", async () => {
    authorizeAsManager();
    vi.mocked(createClient).mockResolvedValue(
      fakeSupabase({ error: { message: "honorarios_forbidden", code: "42501" } }) as never,
    );
    const { POST } = await import("./route");
    const res = await POST(postReq({ account_id: ACCOUNT_ID }), params);
    expect(res.status).toBe(403);
  });

  it("installment already paid (loser of the for update race) → 422 without duplicating the entry", async () => {
    authorizeAsManager();
    vi.mocked(createClient).mockResolvedValue(
      fakeSupabase({ error: { message: "parcela_ja_paga", code: "22023" } }) as never,
    );

    const { POST } = await import("./route");
    const res = await POST(postReq({ account_id: ACCOUNT_ID }), params);

    expect(res.status).toBe(422);
  });

  it("installment not found → 404", async () => {
    authorizeAsManager();
    vi.mocked(createClient).mockResolvedValue(
      fakeSupabase({ error: { message: "parcela_nao_encontrada", code: "P0002" } }) as never,
    );

    const { POST } = await import("./route");
    const res = await POST(postReq({ account_id: ACCOUNT_ID }), params);

    expect(res.status).toBe(404);
  });

  it("invalid account (23503 in the RPC) → readable 422", async () => {
    authorizeAsManager();
    vi.mocked(createClient).mockResolvedValue(
      fakeSupabase({ error: { message: "insert or update on table...", code: "23503" } }) as never,
    );

    const { POST } = await import("./route");
    const res = await POST(postReq({ account_id: ACCOUNT_ID }), params);

    expect(res.status).toBe(422);
  });

  it("module not installed (42P01 in the RPC) → 409 with a clear message", async () => {
    authorizeAsManager();
    vi.mocked(createClient).mockResolvedValue(
      fakeSupabase({ error: { message: "relation does not exist", code: "42P01" } }) as never,
    );

    const { POST } = await import("./route");
    const res = await POST(postReq({ account_id: ACCOUNT_ID }), params);

    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.error.code).toBe("module_not_installed");
  });
  it("account from another organization (function rejects with conta_invalida) → 422", async () => {
    authorizeAsManager();
    vi.mocked(createClient).mockResolvedValue(
      fakeSupabase({ error: { message: "conta_invalida", code: "22023" } }) as never,
    );

    const { POST } = await import("./route");
    const res = await POST(postReq({ account_id: ACCOUNT_ID }), params);

    expect(res.status).toBe(422);
  });

  it("non-UUID Idempotency-Key → 400 without calling the function", async () => {
    authorizeAsManager();
    const supabase = fakeSupabase({ data: null });
    vi.mocked(createClient).mockResolvedValue(supabase as never);

    const { POST } = await import("./route");
    const res = await POST(postReq({ account_id: ACCOUNT_ID }, "nao-e-uuid"), params);

    expect(res.status).toBe(400);
    expect(supabase.rpc).not.toHaveBeenCalled();
  });

  it("a second click with the SAME key returns the original receipt without paying again", async () => {
    authorizeAsManager();
    const supabase = fakeSupabase({ data: null });
    vi.mocked(createClient).mockResolvedValue(supabase as never);
    const receipt = { id: INSTALLMENT_ID, status: "pago", financial_entry_id: "fe-1" };
    vi.mocked(comIdempotencia).mockResolvedValueOnce({
      tipo: "replay",
      resposta: receipt,
      status: 200,
    } as never);

    const { POST } = await import("./route");
    const res = await POST(postReq({ account_id: ACCOUNT_ID }, IDEMPOTENCY_KEY), params);

    expect(res.status).toBe(200);
    expect((await res.json()).data).toEqual(receipt);
    expect(supabase.rpc).not.toHaveBeenCalled();
    // The hash includes the installment: reusing the key for a different installment conflicts instead of replaying.
    expect(comIdempotencia).toHaveBeenCalledWith(
      expect.objectContaining({
        chave: IDEMPOTENCY_KEY,
        organizationId: ORG_ID,
        corpo: { parcela_id: INSTALLMENT_ID, account_id: ACCOUNT_ID },
      }),
    );
  });

  it("the same key with a different body → 409 idempotency_conflict", async () => {
    authorizeAsManager();
    vi.mocked(createClient).mockResolvedValue(fakeSupabase({ data: null }) as never);
    vi.mocked(comIdempotencia).mockResolvedValueOnce({ tipo: "conflito" } as never);

    const { POST } = await import("./route");
    const res = await POST(postReq({ account_id: ACCOUNT_ID }, IDEMPOTENCY_KEY), params);

    expect(res.status).toBe(409);
    expect((await res.json()).error.code).toBe("idempotency_conflict");
  });

  it("a denial inside the idempotency helper reaches the client instead of a 500", async () => {
    authorizeAsManager();
    vi.mocked(createClient).mockResolvedValue(
      fakeSupabase({ error: { message: "parcela_ja_paga", code: "22023" } }) as never,
    );
    vi.mocked(comIdempotencia).mockImplementationOnce(async (entry) => ({
      tipo: "executou",
      ...(await entry.executar()),
    }) as never);

    const { POST } = await import("./route");
    const res = await POST(postReq({ account_id: ACCOUNT_ID }, IDEMPOTENCY_KEY), params);

    expect(res.status).toBe(422);
  });
});
