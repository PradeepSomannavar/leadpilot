import { beforeEach, describe, expect, it, vi } from "vitest";

import { emitLeadActivity } from "@/lib/leads/activity-emitter";

vi.mock("@/lib/audit", () => ({
  audit: vi.fn(async () => undefined),
  isServiceRoleConfigured: vi.fn(() => false),
}));
vi.mock("@/lib/leads/activity-emitter", () => ({
  emitLeadActivity: vi.fn(),
  stageChangeReason: () => "movido",
}));
vi.mock("@/lib/leads/activity-write-failure", () => ({
  recordActivityFailure: vi.fn(async () => undefined),
}));
vi.mock("@/lib/customer-service/origem", () => ({
  observeServiceOrigin: vi.fn(async () => null),
}));
const rpcDoAdmin = vi.hoisted(() =>
  vi.fn((functionValue: string, args: unknown) => Promise.resolve({ error: null })),
);
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: vi.fn(() => ({ rpc: rpcDoAdmin })),
}));

import { moveLeadHandler } from "@/app/api/v1/leads/_handler";
import type { HandlerCtx } from "@/lib/api/handlers/types";

const ORG = "22222222-2222-4222-8222-222222222222";
const LEAD = "33333333-3333-4333-8333-333333333333";
const PIPELINE = "44444444-4444-4444-8444-444444444444";
const STAGE = "55555555-5555-4555-8555-555555555555";
const STAGE_B = "66666666-6666-4666-8666-666666666666";

const LOADED = "2026-09-15T12:00:00.000Z";

const AFTER_MOVE = "2026-09-15T12:00:01.000Z";

const AFTER_OF_ACTIVITY = "2026-09-15T12:00:01.500Z";


function databaseFalse(
  statusAfterUpdate = "open",
  settingsPipeline: unknown = null,

  stageExtra: Record<string, unknown> = {},
) {
  const database = { updatedAt: LOADED, stageId: STAGE, status: "open" };
  vi.mocked(emitLeadActivity).mockImplementation(async () => {
    database.updatedAt = AFTER_OF_ACTIVITY;
    return { ok: true } as never;
  });

  const lead = () => ({
    id: LEAD,
    organization_id: ORG,
    pipeline_id: PIPELINE,
    stage_id: database.stageId,
    contact_id: null,
    status: database.status,
    lost_reason: null,
    updated_at: database.updatedAt,
    custom_fields: {} as Record<string, unknown>,
    won_reason: null,
  });

  const from = (table: string) => {
    if (table === "crm_pipelines") {
      const chain: Record<string, unknown> = {};
      chain.select = () => chain;
      chain.eq = () => chain;
      chain.maybeSingle = async () => ({ data: { settings: settingsPipeline }, error: null });
      return chain;
    }
    if (table === "crm_stages") {
      const chain: Record<string, unknown> = {};
      chain.select = () => chain;
      chain.eq = (col: string, id: string) => {
        chain.id = id;
        return chain;
      };
      chain.order = () => chain;
      chain.limit = () => chain;
      chain.maybeSingle = async () => ({
        data: {
          id: chain.id,
          organization_id: ORG,
          pipeline_id: PIPELINE,
          name: "Stage",
          is_lost: false,
          ...stageExtra,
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
        update: (values: { stage_id: string }) => {
          const write: Record<string, unknown> = {};
          write.eq = () => write;
          write.select = () => write;
          write.maybeSingle = async () => {
            database.stageId = values.stage_id;
            database.updatedAt = AFTER_MOVE;

            database.status = statusAfterUpdate;
            return { data: lead(), error: null };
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
  actor: { type: "user", id: "11111111-1111-4111-8111-111111111111" },
  requestId: "req-1",
  idioma: "en",
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe("moveLeadHandler", () => {
  it("returns the updated_at FINAL, after the activity that the move itself records", async () => {
    const returned = (await moveLeadHandler(databaseFalse() as never, ctx, LEAD, {
      to_stage_id: STAGE_B,
      position_in_stage: 1500,
    })) as { stage_id: string; updated_at: string };

    expect(returned.stage_id).toBe(STAGE_B);
    expect(returned.updated_at).toBe(AFTER_OF_ACTIVITY);
  });

  const FIELDS_EXIGIDOS = {
    fields: [
      {
        key: "concorrente",
        label: "Concorrente",
        type: "text",
        obrigatorio_em: { etapas: [STAGE_B] },
      },
    ],
  };

  it("step that requires empty field: ApiError 422 required_fields_missing with missing", async () => {
    await expect(
      moveLeadHandler(databaseFalse("open", FIELDS_EXIGIDOS) as never, ctx, LEAD, {
        to_stage_id: STAGE_B,
      }),
    ).rejects.toMatchObject({
      status: 422,
      code: "required_fields_missing",
      details: { faltando: [{ chave: "concorrente", rotulo: "Concorrente" }] },
    });
  });

  it("funnel without mandatory_em continues moving (criterion 3 control)", async () => {
    const returned = (await moveLeadHandler(
      databaseFalse("open", {
        fields: [{ key: "concorrente", label: "Concorrente", type: "text", required: true }],
      }) as never,
      ctx,
      LEAD,
      { to_stage_id: STAGE_B },
    )) as { stage_id: string };

    expect(returned.stage_id).toBe(STAGE_B);
  });

  it("the `lead.stage_changed` event takes the status that the UPDATE trigger wrote", async () => {
    await moveLeadHandler(databaseFalse("won") as never, ctx, LEAD, {
      to_stage_id: STAGE_B,
    });

    expect(rpcDoAdmin).toHaveBeenCalledWith(
      "emit_event",
      expect.objectContaining({
        p_event_type: "lead.stage_changed",
        p_payload: expect.objectContaining({ status: "won" }),
      }),
    );
  });

  const EXIGENTE_IN_TWO = {
    fields: [
      {
        key: "concorrente",
        label: "Concorrente",
        type: "text",
        obrigatorio_em: { etapas: [STAGE, STAGE_B] },
      },
    ],
  };

  it("same step passes: reordering within the demanding column does not fall within the ruler", async () => {
    const returned = (await moveLeadHandler(
      databaseFalse("open", EXIGENTE_IN_TWO) as never,
      ctx,
      LEAD,
      { to_stage_id: STAGE, position_in_stage: 1500 },
    )) as { stage_id: string };


    expect(returned.stage_id).toBe(STAGE);
  });

  it("the actual step change remains blocked (the shortcut does not turn into a hole)", async () => {
    await expect(
      moveLeadHandler(databaseFalse("open", EXIGENTE_IN_TWO) as never, ctx, LEAD, {
        to_stage_id: STAGE_B,
      }),
    ).rejects.toMatchObject({ status: 422, code: "required_fields_missing" });
  });

  it("same step in the Gain column: `won_reason_required` does not stop the reordering", async () => {


    const returned = (await moveLeadHandler(
      databaseFalse("open", { won_reason_required: true }, { is_won: true }) as never,
      ctx,
      LEAD,
      { to_stage_id: STAGE, position_in_stage: 2500 },
    )) as { stage_id: string };

    expect(returned.stage_id).toBe(STAGE);
  });
});
