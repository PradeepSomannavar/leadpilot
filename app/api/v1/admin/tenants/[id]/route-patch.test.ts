import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  ator: "aaaaaaaa-0000-4000-8000-000000000001",
  linhaDoAdmin: null as Record<string, unknown> | null,
  isMfaOutstanding: vi.fn(async () => false),
  erroNoUpdate: null as { code?: string; message: string } | null,
  updates: [] as unknown[],
  audit: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  redirect: (destino: string) => {
    throw new Error(`redirect:${destino}`);
  },
}));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: async () => null }));
vi.mock("@/lib/auth/server", () => ({ isMfaOutstandingStrict: h.isMfaOutstanding }));
vi.mock("@/lib/audit", () => ({ audit: h.audit }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: {
      getUser: async () => ({ data: { user: { id: h.ator } } }),
      mfa: { getAuthenticatorAssuranceLevel: async () => ({ data: { currentLevel: "aal1" } }) },
    },
    from: () => {
      const c: Record<string, unknown> = {};
      c.select = () => c;
      c.eq = () => c;
      c.is = () => c;
      c.maybeSingle = async () => ({ data: h.linhaDoAdmin, error: null });
      return c;
    },
  }),
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => {
      const c: Record<string, unknown> = {};
      c.select = () => c;
      c.maybeSingle = async () => ({ data: { id: TENANT, slug: "acme" }, error: null });
      c.update = (values: unknown) => (h.updates.push(values), c);
      c.eq = () => c;
      c.then = (resolve: (v: unknown) => unknown) =>
        Promise.resolve({ error: h.erroNoUpdate }).then(resolve);
      return c;
    },
    rpc: () => Promise.resolve({ error: null }),
  }),
}));

import { PATCH } from "./route";

const TENANT = "bbbbbbbb-0000-4000-8000-000000000001";
const ctx = { params: Promise.resolve({ id: TENANT }) };
const REGISTRATION = {
  display_name: "Acme",
  legal_name: "Acme Ltda",
  cnpj: "12345678000190",
  country: null,
  timezone: "America/Sao_Paulo",
  locale: "en",
  currency: "BRL",
  media_retention_days: 90,
  media_retention_enforced: false,
};
const requestBody = (body: unknown) =>
  new NextRequest(`http://localhost/api/v1/admin/tenants/${TENANT}`, {
    method: "PATCH",
    body: JSON.stringify(body),
    headers: { "content-type": "application/json" },
  });
const admin = (scope: string) => ({ user_id: h.ator, scope, mfa_required: false, revoked_at: null });

beforeEach(() => {
  vi.clearAllMocks();
  h.linhaDoAdmin = admin("full");
  h.isMfaOutstanding.mockResolvedValue(false);
  h.erroNoUpdate = null;
  h.updates = [];
});

describe("PATCH /admin/tenants/[id]", () => {
  it("support_readonly: 403 forbidden_scope without writing", async () => {
    h.linhaDoAdmin = admin("support_readonly");
    const res = await PATCH(requestBody(REGISTRATION), ctx);
    expect(res.status).toBe(403);
    expect((await res.json()).error.code).toBe("forbidden_scope");
    expect(h.updates).toEqual([]);
  });

  it("user with an enrolled factor at aal1: 403 mfa_required without writing", async () => {
    h.isMfaOutstanding.mockResolvedValue(true);
    const res = await PATCH(requestBody(REGISTRATION), ctx);
    expect(res.status).toBe(403);
    expect((await res.json()).error.code).toBe("mfa_required");
    expect(h.updates).toEqual([]);
  });

  it("CNPJ already used by another organization (23505): 409 with the expected message", async () => {
    h.erroNoUpdate = { code: "23505", message: "duplicate key" };
    const res = await PATCH(requestBody(REGISTRATION), ctx);
    expect(res.status).toBe(409);
    expect((await res.json()).error.message).toBe("This company registration number already belongs to another organization.");
  });

  it("country without a reviewed profile: 400 without writing", async () => {
    const res = await PATCH(requestBody({ ...REGISTRATION, country: "ZZ" }), ctx);
    expect(res.status).toBe(400);
    expect((await res.json()).error.message).toBe("Country without a reviewed profile: ZZ");
    expect(h.updates).toEqual([]);
  });

  it("success writes and audits org.updated with via platform_admin", async () => {
    const res = await PATCH(requestBody(REGISTRATION), ctx);
    expect(res.status).toBe(200);
    expect(h.updates).toHaveLength(1);
    // The retention toggle (0557) is part of the shared write; without it,
    // Settings › Company would stop saving it (reported by @Draven9).
    expect(h.updates[0]).toMatchObject({ media_retention_enforced: false });
    expect(h.audit).toHaveBeenCalledTimes(1);
    expect(h.audit.mock.calls[0]?.[0]).toMatchObject({
      action: "org.updated",
      organizationId: TENANT,
      actorUserId: h.ator,
      metadata: { via: "platform_admin" },
    });
  });
});
