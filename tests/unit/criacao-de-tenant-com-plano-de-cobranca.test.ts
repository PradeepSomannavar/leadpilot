import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { bancoFalso, type BancoFalso } from "@/tests/helpers/banco-falso-da-cobranca";

const h = vi.hoisted(() => ({
  ator: "a2180000-0000-4000-8000-000000000001",
  escrita: vi.fn(),
  audit: vi.fn(),
  invite: vi.fn(),
  ligada: false,
  banco: undefined as unknown as BancoFalso,
}));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: async () => null }));
vi.mock("@/lib/auth/server", () => ({ isMfaOutstanding: async () => false, loadAuthUser: async () => null }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/auth/requirePlatformAdmin", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/auth/requirePlatformAdmin")>()),
  requirePlatformAdminWrite: h.escrita,
}));
vi.mock("@/lib/instalacao/modulos", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/instalacao/modulos")>()),
  isModuleEnabled: async (db: unknown, module: string) => module === "cobranca" && h.ligada,
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => h.banco.cliente }));
vi.mock("@/lib/audit", () => ({ audit: h.audit }));
vi.mock("@/lib/auth/issue-invite", () => ({ issueInvite: h.invite }));

import { POST } from "@/app/api/v1/admin/tenants/route";

const ORG = "a2180000-0000-4000-8000-000000000002";
const PLAN = "a2180000-0000-4000-8000-000000000009";
const order = (extra: Record<string, unknown> = {}) =>
  new NextRequest("http://localhost/api/v1/admin/tenants", {
    method: "POST",
    headers: { "Content-Type": "application/json", "Idempotency-Key": "a2180000-0000-4000-8000-000000000003" },
    body: JSON.stringify({ display_name: "Minha organização", slug: "minha-org", owner_email: "owner@example.test", ...extra }),
  });
let planRead: Record<string, unknown> | null;
const pRequest = () =>
  h.banco.rpcs.find((r) => r.nome === "fn_create_tenant_with_owner")?.args.p_request as Record<string, unknown> | undefined;

beforeEach(() => {
  vi.clearAllMocks();
  h.ligada = false;
  planRead = { id: PLAN, intervalo: "mes", trial_dias: 14, max_assentos: null, max_canais: null, arquivado_em: null };
  h.escrita.mockResolvedValue({ user: { id: h.ator, email: "owner@example.test", user_metadata: {} }, platformAdmin: { scope: "full" } });
  h.banco = bancoFalso(
    (c) => (c.tabela === "cobranca_planos" ? { data: planRead } : {}),
    () => ({ data: { id: ORG, display_name: "Minha organização", slug: "minha-org", created: true, invite_id: h.ator, issued_at: 1 } }),
  );
});

describe("POST /api/v1/admin/tenants — billing turned off", () => {
  it("writes the label as always and does not read plans", async () => {
    expect((await POST(order({ plan: "pro" }))).status).toBe(201);
    expect(pRequest()?.plan).toBe("pro");
    expect(pRequest()?.plano_id).toBeUndefined();
    expect(h.banco.cadeias.some((c) => c.tabela === "cobranca_planos")).toBe(false);
    expect(h.audit).toHaveBeenCalledWith(expect.objectContaining({ metadata: expect.objectContaining({ plan: "pro", plano_id: null }) }));
  });
  it("plan_id with billing turned off → 422 plan_invalid, nothing created", async () => {
    const response = await POST(order({ plano_id: PLAN }));
    expect(response.status).toBe(422);
    expect((await response.json()).error.code).toBe("plano_invalido");
    expect(h.banco.rpcs).toEqual([]);
  });
});

describe("POST /api/v1/admin/tenants — billing on", () => {
  beforeEach(() => {
    h.ligada = true;
  });
  it("with plan: plan_id goes to function, old label doesn't", async () => {
    expect((await POST(order({ plan: "standard", plano_id: PLAN }))).status).toBe(201);
    expect(pRequest()?.plano_id).toBe(PLAN);
    expect(pRequest()?.plan).toBeUndefined();
    expect(h.audit).toHaveBeenCalledWith(expect.objectContaining({ metadata: expect.objectContaining({ plan: null, plano_id: PLAN }) }));
  });
  it("no plan: exempt — neither label nor plan", async () => {
    expect((await POST(order({ plan: "standard" }))).status).toBe(201);
    expect(pRequest()?.plan).toBeUndefined();
    expect(pRequest()?.plano_id).toBeUndefined();
  });
  it("archived or non-existent plan → 422 invalid_plan", async () => {
    planRead = { ...planRead, arquivado_em: "2026-09-01T00:00:00Z" };
    expect((await POST(order({ plano_id: PLAN }))).status).toBe(422);
    planRead = null;
    expect((await POST(order({ plano_id: PLAN }))).status).toBe(422);
    expect(h.banco.rpcs).toEqual([]);
  });
  it("plano_id that is not uuid → 400", async () => {
    expect((await POST(order({ plano_id: "basico" }))).status).toBe(400);
    expect(h.banco.rpcs).toEqual([]);
  });
  it("⭐ run: function rejects plan (archived or key off after reading) → 422 invalid_plan, not 'slug already exists'", async () => {
    h.banco = bancoFalso(
      (c) => (c.tabela === "cobranca_planos" ? { data: planRead } : {}),
      () => ({ error: { code: "22023", message: "plano_invalido" } }),
    );
    const response = await POST(order({ plano_id: PLAN }));
    expect(response.status).toBe(422);
    expect((await response.json()).error.code).toBe("plano_invalido");
  });
});
