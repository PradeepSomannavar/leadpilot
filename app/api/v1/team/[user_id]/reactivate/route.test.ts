import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { requireRole } from "@/lib/auth/require-role";
import { createClient } from "@/lib/supabase/server";
import { audit } from "@/lib/audit";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/impersonate/support", () => ({
  requireSupportWrite: vi.fn(async () => null),
}));
vi.mock("@/lib/audit", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  audit: vi.fn(async () => undefined),
}));

const ORG = "11111111-1111-4111-8111-111111111111";
const ADMIN = "22222222-2222-4222-8222-222222222222";
const TARGET = "33333333-3333-4333-8333-333333333333";

/** The observed `update`, for the assertions. */
let lastUpdate: Record<string, unknown> | null = null;

function dbWith(row: unknown, updateError: { message: string; code?: string } | null = null) {
  lastUpdate = null;
  const update = vi.fn((values: Record<string, unknown>) => {
    lastUpdate = values;
    return { eq: vi.fn(async () => ({ error: updateError })) };
  });
  vi.mocked(createClient).mockResolvedValue({
    from: () => ({
      select: () => ({
        eq: () => ({ eq: () => ({ maybeSingle: async () => ({ data: row, error: null }) }) }),
      }),
      update,
    }),
  } as never);
  return { update };
}

function request() {
  return new NextRequest("http://localhost/api/v1/team/x/reactivate", { method: "POST" });
}
const ctx = { params: Promise.resolve({ user_id: TARGET }) };

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: { id: ADMIN, idioma: "pt-BR" },
    org: { orgId: ORG },
  } as never);
});

describe("reactivating a member", () => {
  it("⭐ clears the revocation and gives back the role the person had", async () => {
    dbWith({ id: "m1", user_id: TARGET, role: "agent", revoked_at: "2026-09-10T22:45:53Z" });
    const { POST } = await import("./route");

    const res = await POST(request(), ctx);
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.data.user_id).toBe(TARGET);
    expect(lastUpdate).toMatchObject({ revoked_at: null });
  });

  it("does NOT touch the role — reactivating is not promoting", async () => {
    // Joining the two things would turn a careless reactivation into a silent
    // promotion. Changing the role has a route of its own.
    dbWith({ id: "m1", user_id: TARGET, role: "agent", revoked_at: "2026-09-10T22:45:53Z" });
    const { POST } = await import("./route");
    await POST(request(), ctx);

    expect(lastUpdate).not.toHaveProperty("role");
  });

  it("records who gave the access back — the column keeps no history", async () => {
    dbWith({ id: "m1", user_id: TARGET, role: "manager", revoked_at: "2026-09-10T22:45:53Z" });
    const { POST } = await import("./route");
    await POST(request(), ctx);

    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "member.reactivated",
        actorUserId: ADMIN,
        organizationId: ORG,
        metadata: expect.objectContaining({ target_user_id: TARGET, restored_role: "manager" }),
      }),
    );
  });

  it("is idempotent: whoever is already active does not become an error in the clicker's face", async () => {
    dbWith({ id: "m1", user_id: TARGET, role: "agent", revoked_at: null });
    const { POST } = await import("./route");

    const res = await POST(request(), ctx);
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.data.already_active).toBe(true);
    expect(lastUpdate).toBeNull();
  });

  it("a member from another organization is not found", async () => {
    dbWith(null);
    const { POST } = await import("./route");

    const res = await POST(request(), ctx);
    expect(res.status).toBe(404);
  });

  it("CONTROL — only admin gets through", async () => {
    // Without this case, a route with no gate would go green: any member
    // would give back the access the admin just removed.
    vi.mocked(requireRole).mockResolvedValue({
      ok: false,
      response: new Response(null, { status: 403 }),
    } as never);
    const { POST } = await import("./route");

    const res = await POST(request(), ctx);
    expect(res.status).toBe(403);
  });

  it("a database failure does not become silent success", async () => {
    dbWith({ id: "m1", user_id: TARGET, role: "agent", revoked_at: "2026-09-10T22:45:53Z" }, {
      message: "deadlock",
    });
    const { POST } = await import("./route");

    const res = await POST(request(), ctx);
    expect(res.status).toBe(500);
  });

  it("⭐ plan with no seat left: 409 plan_limit_reached with the number, and nothing is audited", async () => {
    // Billing spec §5: the seat trigger refuses with PT402. It used to be a 500
    // "internal_error" — the admin clicked again and again.
    dbWith(
      { id: "m1", user_id: TARGET, role: "agent", revoked_at: "2026-09-10T22:45:53Z" },
      { code: "PT402", message: "limite_do_plano:assentos:3" },
    );
    const { POST } = await import("./route");

    const res = await POST(request(), ctx);
    const body = await res.json();

    expect(res.status).toBe(409);
    expect(body.error.code).toBe("plan_limit_reached");
    expect(body.error.message).toContain("Your plan allows 3 people and all seats are taken.");
    expect(body.error.details).toEqual({ recurso: "assentos", limite: 3 });
    expect(audit).not.toHaveBeenCalled();
  });
});
