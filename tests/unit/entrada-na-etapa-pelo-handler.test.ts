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


const FIRST_OF_COLUMN = 3000;
const LAST_OF_COLUMN = 4000;

const STEP = 1000;

interface PontaOfColumn {
  primeiro: number | null;
  ultimo: number | null;
}

function databaseFalse(ponta: PontaOfColumn = { primeiro: FIRST_OF_COLUMN, ultimo: LAST_OF_COLUMN }) {
  const writes: Array<Record<string, unknown>> = [];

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
          is_won: false,
          is_lost: false,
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
      const lead = () => ({
        id: LEAD,
        organization_id: ORG,
        pipeline_id: PIPELINE,


        stage_id: STAGE,
        contact_id: null,
        status: "open",
        lost_reason: null,
        updated_at: "2026-09-15T12:00:00.000Z",
        custom_fields: {} as Record<string, unknown>,
        won_reason: null,
      });

      return {
        select: () => {
          const reading: Record<string, unknown> = {};


          let pediuPonta = false;
          let decrescente = false;
          reading.eq = () => reading;
          reading.order = (col: string, opts?: { ascending?: boolean }) => {
            pediuPonta = true;
            decrescente = opts?.ascending === false;
            return reading;
          };
          reading.limit = () => reading;
          reading.maybeSingle = async () => {
            if (!pediuPonta) return { data: lead(), error: null };
            return {
              data: { position_in_stage: decrescente ? ponta.ultimo : ponta.primeiro },
              error: null,
            };
          };
          return reading;
        },
        update: (values: Record<string, unknown>) => {
          writes.push(values);
          const write: Record<string, unknown> = {};
          write.eq = () => write;
          write.select = () => write;
          write.maybeSingle = async () => ({
            data: { ...lead(), stage_id: String(values.stage_id) },
            error: null,
          });
          return write;
        },
      };
    }
    throw new Error(`tabela inesperada: ${table}`);
  };

  return { from, escritas: writes };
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

describe("moveLeadHandler — where the ARRIVING card enters the column (#3461, item 1)", () => {
  it("⭐ no position, another step: enter ABOVE the first card (min − 1000)", async () => {
    const database = databaseFalse();

    await moveLeadHandler(database as never, ctx, LEAD, { to_stage_id: STAGE_B });

    expect(database.escritas).toHaveLength(1);
    expect(database.escritas[0]).toMatchObject({
      stage_id: STAGE_B,


      position_in_stage: FIRST_OF_COLUMN - STEP,
    });
  });

  it("⭐ SAME stage without position continues to go to the END: reordering is not arriving", async () => {
    const database = databaseFalse();

    await moveLeadHandler(database as never, ctx, LEAD, { to_stage_id: STAGE });

    expect(database.escritas[0]).toMatchObject({
      stage_id: STAGE,
      position_in_stage: LAST_OF_COLUMN + STEP,
    });
  });

  it("EXPLICIT position passes intact — whoever dragged it has already decided where to drop", async () => {
    const database = databaseFalse();

    await moveLeadHandler(database as never, ctx, LEAD, {
      to_stage_id: STAGE_B,
      position_in_stage: 3500,
    });

    expect(database.escritas[0]).toMatchObject({ stage_id: STAGE_B, position_in_stage: 3500 });
  });

  it("empty column: the card is born in the usual core (1000)", async () => {
    const database = databaseFalse({ primeiro: null, ultimo: null });

    await moveLeadHandler(database as never, ctx, LEAD, { to_stage_id: STAGE_B });

    expect(database.escritas[0]).toMatchObject({ stage_id: STAGE_B, position_in_stage: 1000 });
  });
});
