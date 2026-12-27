import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { args, fakeDb, type FakeDb, type Answer } from "@/tests/helpers/database-billing-false";

const h = vi.hoisted(() => ({
  ator: "aaaaaaaa-0000-4000-8000-000000000001",
  escrita: vi.fn(),
  audit: vi.fn(),
  ligada: true,
  provedor: "stripe" as "stripe" | "asaas" | null,
  banco: undefined as unknown as FakeDb,
}));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: async () => null }));
vi.mock("@/lib/auth/server", () => ({ isMfaOutstanding: async () => false, loadAuthUser: async () => null }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/auth/requirePlatformAdmin", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/auth/requirePlatformAdmin")>()),
  requirePlatformAdminWrite: h.escrita,
}));
vi.mock("@/lib/installation/modules", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/installation/modules")>()),
  isModuleEnabled: async (_db: unknown, moduleEnabled: string) => moduleEnabled === "cobranca" && h.ligada,
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => h.banco.cliente }));
vi.mock("@/lib/audit", () => ({ audit: h.audit }));
vi.mock("@/lib/billing/settings", () => ({ installationProvider: async () => h.provedor }));

import { PlatformAdminWriteDenied } from "@/lib/auth/requirePlatformAdmin";

import { POST } from "./route";

const BODY = { nome: "Básico", preco_cents: 4990, intervalo: "mes", trial_dias: 14, max_assentos: 3, max_canais: 1, padrao_no_cadastro: true };
const PLANO = { id: "cccccccc-0000-4000-8000-000000000001", ...BODY, moeda: "BRL", teto_ia_usd_cents: null, arquivado_em: null };
const PLANO_DB = {
  id: "cccccccc-0000-4000-8000-000000000001",
  name: "Básico",
  price_cents: 4990,
  currency: "BRL",
  billing_interval: "month",
  trial_days: 14,
  max_seats: 3,
  max_channels: 1,
  ai_cap_usd_cents: null,
  default_at_signup: true,
  archived_at: null,
};
const request = (body: unknown) =>
  new NextRequest("http://localhost/api/v1/admin/cobranca/planos", {
    method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" },
  });

let response: Answer;
beforeEach(() => {
  vi.clearAllMocks();
  h.ligada = true;
  h.provedor = "stripe";
  h.escrita.mockResolvedValue({ user: { id: h.ator }, platformAdmin: { user_id: h.ator, scope: "full", mfa_required: false } });
  response = { data: PLANO_DB };
  h.banco = fakeDb(() => response);
});

describe("POST /api/v1/admin/cobranca/planos", () => {
  it("⭐ USD plan with Stripe (migration 9332): saves the requested currency", async () => {
    const res = await POST(request({ ...BODY, moeda: "USD" }));
    expect(res.status).toBe(201);
    expect(args(h.banco.cadeias[0]!, "insert")?.[0]).toEqual({
      name: "Básico", price_cents: 4990, currency: "USD", billing_interval: "month",
      trial_days: 14, max_seats: 3, max_channels: 1, default_at_signup: true, updated_by: h.ator,
    });
  });

  it("⭐ EUR plan with Asaas: 422 with a message, nothing saved — Asaas would charge the amount as BRL", async () => {
    h.provedor = "asaas";
    const res = await POST(request({ ...BODY, moeda: "EUR" }));
    expect(res.status).toBe(422);
    expect((await res.json()).error.message).toBe("Asaas only charges in reais. For dollars or euros, connect Stripe.");
    expect(h.banco.cadeias).toEqual([]);
  });

  it("BRL plan with Asaas continues as before", async () => {
    h.provedor = "asaas";
    expect((await POST(request(BODY))).status).toBe(201);
  });

  it("creates the plan with its creator and audits cobranca.plano_salvo", async () => {
    const res = await POST(request(BODY));
    expect(res.status).toBe(201);
    expect((await res.json()).data).toEqual(PLANO);
    expect(h.banco.cadeias).toHaveLength(1);
    const [insercao] = h.banco.cadeias;
    expect(insercao!.tabela).toBe("billing_plans");
    expect(args(insercao!, "insert")?.[0]).toEqual({
      name: "Básico", price_cents: 4990, billing_interval: "month",
      trial_days: 14, max_seats: 3, max_channels: 1, default_at_signup: true, updated_by: h.ator,
    });
    expect(h.audit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "cobranca.plano_salvo", actorUserId: h.ator, resourceId: PLANO.id }),
    );
  });

  it("setting disabled → 404, and the database is untouched", async () => {
    h.ligada = false;
    expect((await POST(request(BODY))).status).toBe(404);
    expect(h.banco.cadeias).toEqual([]);
  });

  it("support_readonly → 403 forbidden_scope, nothing saved", async () => {
    h.escrita.mockRejectedValueOnce(new PlatformAdminWriteDenied("forbidden_scope", "read-only"));
    const res = await POST(request(BODY));
    expect(res.status).toBe(403);
    expect((await res.json()).error.code).toBe("forbidden_scope");
    expect(h.banco.cadeias).toEqual([]);
  });

  it.each([
    ["preço abaixo de R$ 5", { ...BODY, preco_cents: 499 }],
    ["teste grátis acima de 90 dias", { ...BODY, trial_dias: 91 }],
    ["intervalo fora do vocabulário", { ...BODY, intervalo: "semana" }],
    ["teto de IA abaixo de US$ 1", { ...BODY, teto_ia_usd_cents: 99 }],
    ["moeda fora do vocabulário (BRL, USD, EUR)", { ...BODY, moeda: "JPY" }],
    ["nome em branco", { ...BODY, nome: "  " }],
  ])("%s → 400 without writing", async (_case, responseBody) => {
    expect((await POST(request(responseBody))).status).toBe(400);
    expect(h.banco.cadeias).toEqual([]);
    expect(h.audit).not.toHaveBeenCalled();
  });

  it("second sign-up plan (billing_plans_one_default index) → 409 state_conflict", async () => {
    response = { error: { code: "23505", message: "duplicate key" } };
    const res = await POST(request(BODY));
    expect(res.status).toBe(409);
    expect((await res.json()).error.code).toBe("state_conflict");
    expect(h.audit).not.toHaveBeenCalled();
  });

  it("database error → 500 without an audit entry", async () => {
    response = { error: { code: "XX000", message: "boom" } };
    expect((await POST(request(BODY))).status).toBe(500);
    expect(h.audit).not.toHaveBeenCalled();
  });
});
