import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  ator: "aaaaaaaa-0000-4000-8000-000000000001",
  linhaDoAdmin: null as Record<string, unknown> | null,
  isMfaOutstanding: vi.fn(async () => false),
  erroNoUpdate: null as { code?: string; message: string } | null,
  updates: [] as unknown[],
  audit: vi.fn(),
  modulo: true,
}));
vi.mock("next/navigation", () => ({
  redirect: (destino: string) => {
    throw new Error(`redirect:${destino}`);
  },
}));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: async () => null }));
vi.mock("@/lib/auth/server", () => ({ isMfaOutstandingStrict: h.isMfaOutstanding }));
vi.mock("@/lib/audit", () => ({ audit: h.audit }));
vi.mock("@/lib/installation/modules", () => ({ isModuleEnabled: async () => h.modulo }));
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
      c.upsert = async (filterValues: unknown) => {
        h.updates.push(filterValues);
        return { error: h.erroNoUpdate };
      };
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
const REGISTRATION = { habilitada: true, limite_clientes: 5 };
const request = (body: unknown) =>
  new NextRequest(`http://localhost/api/v1/admin/tenants/${TENANT}/agencia`, {
    method: "PATCH",
    body: JSON.stringify(body),
    headers: { "content-type": "application/json" },
  });
const admin = (scope: string) => ({
  user_id: h.ator,
  scope,
  mfa_required: false,
  revoked_at: null,
});
beforeEach(() => {
  vi.clearAllMocks();
  h.linhaDoAdmin = admin("full");
  h.isMfaOutstanding.mockResolvedValue(false);
  h.erroNoUpdate = null;
  h.updates = [];
  h.modulo = true;
});
describe("platform-only agency configuration", () => {
  it("module disabled (doc 321): returns 404 before authorization, without writing or auditing", async () => {
    h.modulo = false;
    expect((await PATCH(request(REGISTRATION), ctx)).status).toBe(404);
    expect(h.updates).toEqual([]);
    expect(h.audit).not.toHaveBeenCalled();
  });
  it("rejects users without global admin access before writing", async () => {
    h.linhaDoAdmin = null;
    expect((await PATCH(request(REGISTRATION), ctx)).status).toBe(403);
    expect(h.updates).toEqual([]);
  });
  it("rejects read-only support", async () => {
    h.linhaDoAdmin = admin("support_readonly");
    expect((await PATCH(request(REGISTRATION), ctx)).status).toBe(403);
    expect(h.updates).toEqual([]);
  });
  it("rejects when MFA is still required", async () => {
    h.isMfaOutstanding.mockResolvedValue(true);
    expect((await PATCH(request(REGISTRATION), ctx)).status).toBe(403);
    expect(h.updates).toEqual([]);
  });
  it("rejects attempts to select another organization in the body", async () => {
    expect((await PATCH(request({ ...REGISTRATION, organization_id: h.ator }), ctx)).status).toBe(422);
    expect(h.updates).toEqual([]);
  });
  it("writes to the target in the path and audits the actual actor", async () => {
    expect((await PATCH(request(REGISTRATION), ctx)).status).toBe(200);
    expect(h.updates).toEqual([
      { organization_id: TENANT, enabled: REGISTRATION.habilitada, client_limit: REGISTRATION.limite_clientes },
    ]);
    expect(h.audit).toHaveBeenCalledWith(
      expect.objectContaining({
        actorUserId: h.ator,
        organizationId: TENANT,
        actingAsPlatformAdmin: true,
      }),
    );
  });
  it("rejects an invalid hierarchy without writing a success audit entry", async () => {
    h.erroNoUpdate = { code: "23514", message: "agencia_cliente_nao_pode_ser_agencia" };
    expect((await PATCH(request(REGISTRATION), ctx)).status).toBe(409);
    expect(h.audit).not.toHaveBeenCalled();
  });
});
