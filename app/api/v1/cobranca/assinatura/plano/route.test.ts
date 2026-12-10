import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ papel: vi.fn(), trocar: vi.fn(), audit: vi.fn(), taxaOk: true }));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: h.papel }));
vi.mock("@/lib/installation/modulos", () => ({ isModuleEnabled: async () => true }));
vi.mock("@/lib/ai/dispatcher/rate-limit", () => ({ checkRateLimit: async () => ({ allowed: h.taxaOk }) }));
vi.mock("@/lib/billing/switch", () => ({ switchOrganizationPlan: h.trocar }));
vi.mock("@/lib/audit", () => ({ audit: h.audit }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: async () => null }));

import { POST } from "./route";

const ORG = "13131313-0000-4000-8000-000000000001";
const PLANO = "13131313-0000-4000-8000-0000000000aa";
const changePlan = (body: unknown) =>
  POST(new NextRequest("http://localhost/api/v1/cobranca/assinatura/plano", { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } }));

beforeEach(() => {
  vi.clearAllMocks();
  h.taxaOk = true;
  h.papel.mockResolvedValue({ ok: true, user: { id: "admin-1" }, org: { orgId: ORG } });
});

describe("plan change by the company", () => {
  it("more than 10 per minute from the same company: 429 and the change does not even start", async () => {
    h.taxaOk = false;
    expect((await changePlan({ plano_id: PLANO })).status).toBe(429);
    expect(h.trocar).not.toHaveBeenCalled();
  });

  it("⭐ schedules for the next paid billing cycle, says from when, and audits with whoever clicked", async () => {
    h.trocar.mockResolvedValue({ ok: true, changed: true, quando: "agendado", planoId: "atual", planoAgendadoId: PLANO, valeAPartirDe: "2026-11-01T00:00:00.000Z", de: "atual" });
    expect((await (await changePlan({ plano_id: PLANO })).json()).data).toEqual({
      changed: true, quando: "agendado", plano_id: "atual", plano_agendado_id: PLANO, vale_a_partir_de: "2026-11-01T00:00:00.000Z", url_pagamento: null,
    });
    expect(h.trocar).toHaveBeenCalledWith({}, ORG, PLANO);
    expect(h.audit).toHaveBeenCalledWith(expect.objectContaining({ action: "cobranca.plano_trocado", actorUserId: "admin-1", organizationId: ORG, metadata: { de: "atual", para: PLANO, quando: "agendado" } }));
  });

  it("the rejection arrives with the code and what to remove", async () => {
    h.trocar.mockResolvedValue({ ok: false, status: 409, code: "plan_limit_reached", message: "O uso atual não cabe no plano escolhido.", details: { excedente: { assentos: 2 } } });
    const res = await changePlan({ plano_id: PLANO });
    expect(res.status).toBe(409);
    expect((await res.json()).error).toMatchObject({ code: "plan_limit_reached", details: { excedente: { assentos: 2 } } });
    expect(h.audit).not.toHaveBeenCalled();
  });

  it("body without a plan: 400", async () => {
    expect((await changePlan({})).status).toBe(400);
    expect(h.trocar).not.toHaveBeenCalled();
  });
});
