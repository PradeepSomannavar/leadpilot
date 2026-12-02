import { describe, expect, it, vi } from "vitest";

import { ApiError } from "@/lib/api/types";
import type { HandlerCtx } from "@/lib/api/handlers/types";

vi.mock("@/lib/audit", () => ({
  audit: vi.fn(async () => undefined),
  isServiceRoleConfigured: vi.fn(() => false),
}));
vi.mock("@/lib/leads/activity-emitter", () => ({
  emitLeadActivity: vi.fn(async () => ({ ok: true })),
  stageChangeReason: () => ({ source: "user", reason: "move" }),
}));
vi.mock("@/lib/leads/activity-write-failure", () => ({
  registraFalhaDeAtividade: vi.fn(async () => undefined),
}));

import { moveLeadHandler } from "@/app/api/v1/leads/_handler";

const ORG = "22222222-2222-4222-8222-222222222222";
const LEAD = "33333333-3333-4333-8333-333333333333";
const PIPELINE_OF_ORIGIN = "44444444-4444-4444-8444-444444444444";
const OTHER_PIPELINE = "55555555-5555-4555-8555-555555555555";
const STAGE_OTHER_PIPELINE = "66666666-6666-4666-8666-666666666666";


function customerStub() {
  return {
    from: (table: string) => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () =>
            table === "crm_leads"
              ? {
                  data: {
                    id: LEAD,
                    organization_id: ORG,
                    pipeline_id: PIPELINE_OF_ORIGIN,
                    stage_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
                    status: "open",
                    updated_at: "2026-09-15T10:00:00.000Z",
                  },
                  error: null,
                }
              : {
                  data: {
                    id: STAGE_OTHER_PIPELINE,
                    organization_id: ORG,
                    pipeline_id: OTHER_PIPELINE,
                    name: "Triagem",
                    is_lost: false,
                  },
                  error: null,
                },
        }),
      }),
    }),
  };
}

const ctx: HandlerCtx = {
  organization_id: ORG,
  actor: { type: "user", id: "11111111-1111-4111-8111-111111111111" },
  requestId: "req-1",
  idioma: "en",
};

async function moveToOtherPipeline(): Promise<ApiError> {
  try {
    await moveLeadHandler(customerStub() as never, ctx, LEAD, {
      to_stage_id: STAGE_OTHER_PIPELINE,
    });
  } catch (err) {
    if (err instanceof ApiError) return err;
    throw err;
  }
  throw new Error("esperava a recusa de fronteira de funil, e o handler não recusou");
}

describe("move a deal to ANOTHER funnel stage, using the handler", () => {
  it("refuses with 422 `pipeline_immutable_use_clone`", async () => {
    const err = await moveToOtherPipeline();
    expect(err.status).toBe(422);
    expect(err.code).toBe("pipeline_immutable_use_clone");
  });

  it("and POINTS the path: the clone endpoint goes to `details`", async () => {
    const err = await moveToOtherPipeline();
    expect(err.details).toMatchObject({ use: "/api/v1/leads/{id}/clone" });
  });

  it("the message names the endpoint, not just the ban", async () => {
    const err = await moveToOtherPipeline();
    expect(err.message).toContain("/api/v1/leads/[id]/clone");
  });
});
