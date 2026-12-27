import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/webhooks/secrets", () => ({
  encryptRuleActionSecrets: async (_admin: unknown, actions: unknown) => actions,
}));

import { ORG_ID, PIPE, authOk, stage, pipelineRow, makeDb } from "@/tests/helpers/stages-db-double";

const LOSS_STAGE = "55555555-5555-4555-8555-555555555555";
const COMMON_STAGE = "66666666-6666-4666-8666-666666666666";

function reqPost(body: unknown) {
  return new NextRequest("http://localhost/api/v1/automation-rules", {
    method: "POST",
    body: JSON.stringify(body),
    headers: { "content-type": "application/json" },
  });
}

function rule(stageId: string, extra: Record<string, unknown> = {}) {
  return {
    name: "Etapa parada vai para perdido",
    trigger_event: "lead.stage_stale",
    trigger_config: { dias: 7 },
    actions: [{ type: "create_or_move_lead", config: { pipeline_id: PIPE, stage_id: stageId, ...extra } }],
  };
}

function dbWithStages() {
  return makeDb({
    pipelines: [pipelineRow({ id: PIPE, name: "Funil comercial" })],
    stages: [
      stage({ id: COMMON_STAGE, name: "Triagem", position: 1000 }),
      stage({ id: LOSS_STAGE, name: "Lost", position: 2000, is_lost: true }),
    ],
  });
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("POST /api/v1/automation-rules — a loss stage requires a reason (#4297)", () => {
  it("without a reason → 422 naming the field, and NO rule is saved", async () => {
    authOk();
    const db = dbWithStages();
    const { POST } = await import("./route");

    const res = await POST(reqPost(rule(LOSS_STAGE)));
    const body = (await res.json()) as { error: { code: string; message: string; details?: unknown } };

    expect(res.status).toBe(422);
    // The message NAMES the field — this is what the screen displays on save.
    expect(body.error.message).toContain("Loss reason");
    expect(body.error.message).toContain("Lost");
    expect(body.error.details).toEqual({ campo: "Loss reason" });
    expect(db.escritas).toEqual([]);
  });

  it("with a reason → creates the rule (positive control)", async () => {
    authOk();
    const db = dbWithStages();
    const { POST } = await import("./route");

    const res = await POST(reqPost(rule(LOSS_STAGE, { lost_reason: "price" })));

    expect(res.status).toBe(201);
    const savedRule = db.escritas.find((e) => e.table === "automation_rules" && e.tipo === "insert");
    expect(savedRule).toBeDefined();
    const patch = savedRule!.patch as Record<string, unknown>;
    expect(JSON.stringify(patch.actions)).toContain("price");
  });

  it("a stage that is NOT a loss stage → creates without a reason, as before (#4297 does not ask for what it should not)", async () => {
    authOk();
    const db = dbWithStages();
    const { POST } = await import("./route");

    const res = await POST(reqPost(rule(COMMON_STAGE)));

    expect(res.status).toBe(201);
    expect(db.escritas.some((e) => e.table === "automation_rules" && e.tipo === "insert")).toBe(true);
  });
});

describe("PATCH /api/v1/automation-rules/[id] — a loss stage requires a reason (#4297)", () => {
  const RULE_ID = "77777777-7777-4777-8777-777777777777";

  function dbWithRule() {
    return makeDb({
      pipelines: [pipelineRow({ id: PIPE, name: "Funil comercial" })],
      stages: [
        stage({ id: COMMON_STAGE, name: "Triagem", position: 1000 }),
        stage({ id: LOSS_STAGE, name: "Lost", position: 2000, is_lost: true }),
      ],
      automationRules: [
        {
          id: RULE_ID,
          organization_id: ORG_ID,
          trigger_event: "lead.stage_stale",
          trigger_config: { dias: 7 },
          // THE LEGACY RULE: points to the loss stage and has no reason.
          actions: [{ type: "create_or_move_lead", config: { pipeline_id: PIPE, stage_id: LOSS_STAGE } }],
        },
      ],
    });
  }

  function reqPatch(body: unknown) {
    return new NextRequest(`http://localhost/api/v1/automation-rules/${RULE_ID}`, {
      method: "PATCH",
      body: JSON.stringify(body),
      headers: { "content-type": "application/json" },
    });
  }

  const ctx = { params: Promise.resolve({ id: RULE_ID }) };

  it("rewriting actions that point to the loss stage without a reason → 422 and NO writes", async () => {
    authOk();
    const db = dbWithRule();
    const { PATCH } = await import("./[id]/route");

    const res = await PATCH(reqPatch({ actions: rule(LOSS_STAGE).actions }), ctx);
    const body = (await res.json()) as { error: { message: string; details?: unknown } };

    expect(res.status).toBe(422);
    expect(body.error.message).toContain("Loss reason");
    expect(body.error.details).toEqual({ campo: "Loss reason" });
    expect(db.escritas).toEqual([]);
  });

  it("enabling/disabling the legacy rule still succeeds — it fails during execution, not at the switch", async () => {
    authOk();
    const db = dbWithRule();
    const { PATCH } = await import("./[id]/route");

    const res = await PATCH(reqPatch({ is_active: true }), ctx);

    expect(res.status).toBe(200);
    expect(db.escritas.some((e) => e.table === "automation_rules" && e.tipo === "update")).toBe(true);
  });

  it("rewriting actions WITH the reason → 200", async () => {
    authOk();
    const db = dbWithRule();
    const { PATCH } = await import("./[id]/route");

    const res = await PATCH(reqPatch({ actions: rule(LOSS_STAGE, { lost_reason: "price" }).actions }), ctx);

    expect(res.status).toBe(200);
    const write = db.escritas.find((e) => e.table === "automation_rules" && e.tipo === "update");
    expect(JSON.stringify(write?.patch)).toContain("price");
  });
});
