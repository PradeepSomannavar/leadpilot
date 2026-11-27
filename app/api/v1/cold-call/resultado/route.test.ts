import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { moveLeadHandler } from "@/app/api/v1/leads/_handler";
import { requireRole } from "@/lib/auth/require-role";
import { MOTIVOS_DE_PERDA_DO_COLD_CALL } from "@/lib/cold-call/regras";
import { moduloLigado } from "@/lib/instalacao/modulos";
import { emitLeadActivity } from "@/lib/leads/activity-emitter";
import { encerraDemanda } from "@/lib/leads/encerramento";
import { createClient } from "@/lib/supabase/server";

import { POST } from "./route";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn(() => ({})) }));
vi.mock("@/lib/instalacao/modulos", () => ({ moduloLigado: vi.fn() }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/app/api/v1/leads/_handler", () => ({ moveLeadHandler: vi.fn(async () => undefined) }));
vi.mock("@/lib/leads/encerramento", () => ({ encerraDemanda: vi.fn(async () => undefined) }));
vi.mock("@/lib/leads/activity-emitter", () => ({ emitLeadActivity: vi.fn(async () => ({ ok: true })) }));

const ORG = "22222222-2222-4222-8222-222222222222";
const LEAD = "33333333-3333-4333-8333-333333333333";

function database(contact: Record<string, boolean>) {
  const rows: Record<string, unknown> = {
    crm_leads: {
      id: LEAD,
      pipeline_id: "funil",
      stage_id: "etapa-fila",
      contact_id: "contato",
      crm_pipelines: { settings: { cold_call: { ativo: true, roteiro: "" }, lost_reasons: [...MOTIVOS_DE_PERDA_DO_COLD_CALL] } },
    },
    contacts: { is_blocked: false, is_personal: false, is_anonymized: false, ...contact },
    crm_stages: { id: "etapa-nao-atendeu" },
  };
  return {
    from: (table: string) => {
      const query = {
        select: () => query,
        eq: () => query,
        maybeSingle: async () => ({ data: rows[table] ?? null, error: null }),
      };
      return query;
    },
  };
}

async function recordOutcome(outcome: string, contact: Record<string, boolean> = {}) {
  vi.mocked(createClient).mockResolvedValue(database(contact) as never);
  const response = await POST(
    new NextRequest("http://localhost/api/v1/cold-call/resultado", {
      method: "POST",
      body: JSON.stringify({ lead_id: LEAD, resultado: outcome }),
      headers: { "content-type": "application/json" },
    }),
  );
  return { status: response.status, corpo: (await response.json()) as { error?: { code: string } } };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(moduloLigado).mockResolvedValue(true);
  vi.mocked(requireRole).mockResolvedValue({ ok: true, org: { orgId: ORG }, user: { id: "u", idioma: "pt-BR" } } as never);
});

describe("a contact who cannot receive calls gets no call outcome", () => {
  const cases: Array<{ estado: Record<string, boolean>; status: number; code: string }> = [
    { estado: { is_blocked: true }, status: 403, code: "forbidden" },
    { estado: { is_personal: true }, status: 403, code: "forbidden" },
    { estado: { is_anonymized: true }, status: 422, code: "contact_anonymized" },
  ];
  for (const { estado: state, status, code } of cases) {
    it(`${Object.keys(state)[0]}: ${status} ${code}, and the lead does not move`, async () => {
      const r = await recordOutcome("nao_atendeu", state);
      expect(r.status).toBe(status);
      expect(r.corpo.error?.code).toBe(code);
      expect(moveLeadHandler).not.toHaveBeenCalled();
      expect(emitLeadActivity).not.toHaveBeenCalled();
    });
  }

  it("removing the lead from the queue succeeds, even when blocked", async () => {
    const r = await recordOutcome("removido", { is_blocked: true });
    expect(r.status).toBe(200);
    expect(encerraDemanda).toHaveBeenCalledTimes(1);
  });

  it("control: a regular contact gets an outcome and moves", async () => {
    const r = await recordOutcome("nao_atendeu");
    expect(r.status).toBe(200);
    expect(moveLeadHandler).toHaveBeenCalledTimes(1);
  });
});

describe("the module is disabled", () => {
  it("returns 404 and does not move anything", async () => {
    vi.mocked(moduloLigado).mockResolvedValue(false);
    const r = await recordOutcome("nao_atendeu");
    expect(r.status).toBe(404);
    expect(moveLeadHandler).not.toHaveBeenCalled();
  });
});
