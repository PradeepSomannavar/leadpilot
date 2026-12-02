import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/audit", () => ({
  audit: vi.fn(async () => undefined),
  isServiceRoleConfigured: vi.fn(() => false),
}));
vi.mock("@/lib/leads/activity-emitter", () => ({
  emitLeadActivity: vi.fn(async () => ({ ok: true })),
  stageChangeReason: () => "movido",
}));
vi.mock("@/lib/leads/activity-write-failure", () => ({
  registraFalhaDeAtividade: vi.fn(async () => undefined),
}));
vi.mock("@/lib/atendimento/origem", () => ({
  observeServiceOrigin: vi.fn(async () => null),
}));
const rpcDoAdmin = vi.hoisted(() => vi.fn(async () => ({ error: null })));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: vi.fn(() => ({ rpc: rpcDoAdmin })),
}));
const mold = vi.hoisted(() => ({
  recorrenciaDoNegocio: vi.fn(async () => ({ estado: "criado" })),
  desativaRecorrenciaDoNegocio: vi.fn(async () => ({ estado: "desativado" })),
}));
vi.mock("@/lib/financeiro/recorrencia-do-negocio", () => mold);

import { moveLeadHandler } from "@/app/api/v1/leads/_handler";
import type { HandlerCtx } from "@/lib/api/handlers/types";

const ORG = "22222222-2222-4222-8222-222222222222";
const LEAD = "33333333-3333-4333-8333-333333333333";
const PIPELINE = "44444444-4444-4444-8444-444444444444";
const STAGE = "55555555-5555-4555-8555-555555555555";
const STAGE_B = "66666666-6666-4666-8666-666666666666";
const USER = "11111111-1111-4111-8111-111111111111";
const CREATED_IN = "2026-03-05T23:30:00.000Z";

function databaseFalse(options: {
  etapa: { is_won?: boolean; is_lost?: boolean };
  recurringValueCents?: number | null;

  jaNaEtapa?: string;
}) {
  let stageCurrent = options.jaNaEtapa ?? STAGE;
  const lead = () => ({
    id: LEAD,
    organization_id: ORG,
    pipeline_id: PIPELINE,
    stage_id: stageCurrent,
    contact_id: null,
    status: "open",
    lost_reason: null,
    updated_at: "2026-09-15T12:00:00.000Z",
    custom_fields: {},
    won_reason: null,
    created_at: CREATED_IN,
    recurring_value_cents: options.recurringValueCents ?? null,
    recurring_months: 12,
  });

  const from = (table: string) => {
    if (table === "crm_pipelines") {
      const chain: Record<string, unknown> = {};
      chain.select = () => chain;
      chain.eq = () => chain;
      chain.maybeSingle = async () => ({ data: { settings: null }, error: null });
      return chain;
    }
    if (table === "crm_stages") {
      const chain: Record<string, unknown> = {};
      chain.select = () => chain;
      chain.eq = () => chain;
      chain.order = () => chain;
      chain.limit = () => chain;
      chain.maybeSingle = async () => ({
        data: {
          id: STAGE_B,
          organization_id: ORG,
          pipeline_id: PIPELINE,
          name: "Stage",
          is_won: options.etapa.is_won ?? false,
          is_lost: options.etapa.is_lost ?? false,
        },
        error: null,
      });
      return chain;
    }
    if (table === "crm_lead_activities") {
      const chain: Record<string, unknown> = {};
      chain.select = () => chain;
      chain.eq = () => chain;
      chain.order = () => chain;
      chain.limit = async () => ({ data: [], error: null });
      return chain;
    }
    if (table === "crm_leads") {
      return {
        select: () => {
          const reading: Record<string, unknown> = {};
          reading.eq = () => reading;
          reading.order = () => reading;
          reading.limit = () => reading;
          reading.maybeSingle = async () => ({ data: lead(), error: null });
          return reading;
        },
        update: () => {
          const write: Record<string, unknown> = {};
          write.eq = () => write;
          write.select = () => write;
          write.maybeSingle = async () => {
            stageCurrent = STAGE_B;
            return {
              data: {
                ...lead(),
                stage_id: STAGE_B,
                status: options.etapa.is_won ? "won" : options.etapa.is_lost ? "lost" : "open",
              },
              error: null,
            };
          };
          return write;
        },
      };
    }
    throw new Error(`tabela inesperada: ${table}`);
  };

  return { from };
}

const ctx: HandlerCtx = {
  organization_id: ORG,
  actor: { type: "user", id: USER },
  requestId: "req-3602",
  idioma: "en",
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe("moveLeadHandler — the closing finance", () => {
  it("gain with recurrence: calls the template ONCE, with business, value and created_at", async () => {
    await moveLeadHandler(databaseFalse({ etapa: { is_won: true }, recurringValueCents: 50_000 }) as never, ctx, LEAD, {
      to_stage_id: STAGE_B,
    });

    expect(mold.recorrenciaDoNegocio).toHaveBeenCalledTimes(1);
    expect(mold.recorrenciaDoNegocio).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        organizationId: ORG,
        leadId: LEAD,
        pipelineId: PIPELINE,
        valorCents: 50_000,
        criadoEm: CREATED_IN,
        meses: 12,
        userId: USER,
      }),
    );
    expect(mold.desativaRecorrenciaDoNegocio).not.toHaveBeenCalled();
  });

  it("gain WITHOUT declared recurrence does not touch the financial", async () => {
    await moveLeadHandler(databaseFalse({ etapa: { is_won: true }, recurringValueCents: null }) as never, ctx, LEAD, {
      to_stage_id: STAGE_B,
    });

    expect(mold.recorrenciaDoNegocio).not.toHaveBeenCalled();
    expect(mold.desativaRecorrenciaDoNegocio).not.toHaveBeenCalled();
  });

  it("lost disables the recurrence of THAT deal", async () => {
    await moveLeadHandler(databaseFalse({ etapa: { is_lost: true } }) as never, ctx, LEAD, {
      to_stage_id: STAGE_B,
      lost_reason: "without a reply",
    });

    expect(mold.desativaRecorrenciaDoNegocio).toHaveBeenCalledTimes(1);
    expect(mold.desativaRecorrenciaDoNegocio).toHaveBeenCalledWith(expect.anything(), {
      organizationId: ORG,
      leadId: LEAD,
    });
    expect(mold.recorrenciaDoNegocio).not.toHaveBeenCalled();
  });

  it("reordering within the won step DOES NOT create mold again", async () => {
    await moveLeadHandler(
      databaseFalse({ etapa: { is_won: true }, recurringValueCents: 50_000, jaNaEtapa: STAGE_B }) as never,
      ctx,
      LEAD,
      { to_stage_id: STAGE_B, position_in_stage: 2000 },
    );

    expect(mold.recorrenciaDoNegocio).not.toHaveBeenCalled();
    expect(mold.desativaRecorrenciaDoNegocio).not.toHaveBeenCalled();
  });

  it("Financial failure DOES NOT bring down the business movement", async () => {
    mold.recorrenciaDoNegocio.mockRejectedValueOnce(new Error("banco fora"));

    const returned = (await moveLeadHandler(
      databaseFalse({ etapa: { is_won: true }, recurringValueCents: 50_000 }) as never,
      ctx,
      LEAD,
      { to_stage_id: STAGE_B },
    )) as { stage_id: string };

    expect(returned.stage_id).toBe(STAGE_B);
  });
});
