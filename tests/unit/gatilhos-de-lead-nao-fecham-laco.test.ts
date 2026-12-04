// @vitest-environment node
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const deps = vi.hoisted(() => ({
  executar: vi.fn(async (ctxLocal: unknown, configLocal: unknown) => ({ type: "x", status: "success" as const })),
  gravada: { id: "", trigger_event: "", actions: [] as Array<{ type: string; config: unknown }> },
  atualizou: false,
}));

vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined), isServiceRoleConfigured: () => true }));
vi.mock("@/lib/automation/actions", () => ({
  getAction: (type: string) => ({ type, execute: (ctx: unknown, config: unknown) => deps.executar(ctx, config) }),
}));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: async () => null }));
vi.mock("@/lib/auth/require-role", () => ({
  requireRole: async () => ({
    ok: true,
    user: { id: "11111111-1111-4111-8111-111111111111", idioma: "pt-BR" },
    org: { orgId: ORG, role: "manager" },
  }),
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: () => {
      const chain = {
        select: () => chain,
        eq: () => chain,
        update: () => {
          deps.atualizou = true;
          return chain;
        },
        maybeSingle: async () => ({ data: deps.gravada, error: null }),
        single: async () => ({ data: deps.gravada, error: null }),
      };
      return chain;
    },
  }),
}));

import { PATCH } from "@/app/api/v1/automation-rules/[id]/route";
import { runAutomationForEvent } from "@/lib/automation/engine";
import type { EventRow } from "@/lib/event-log/dispatcher";
import {
  createAutomationRuleSchema,
  GATILHOS_DO_TRIGGER_DE_LEAD,
  updateAutomationRuleSchema,
} from "@/lib/schemas/webhooks";

const ORG = "22222222-2222-4222-8222-222222222222";
const RULE = "33333333-3333-4333-8333-333333333333";
const LEAD = "44444444-4444-4444-8444-444444444444";
const UUID = "55555555-5555-4555-8555-555555555555";

const ASSIGN = { type: "assign_owner", config: { user_id: UUID } };
const MOVE = { type: "create_or_move_lead", config: { pipeline_id: UUID, stage_id: UUID } };
const WARN = { type: "call_webhook", config: { url: "https://erp.exemplo/ganho" } };

function rule(trigger_event: string, actions: unknown[]) {
  return { name: "r", trigger_event, conditions: [], actions };
}

describe("schema: trigger triggers refuse actions that rewrite the lead", () => {
  for (const trigger of GATILHOS_DO_TRIGGER_DE_LEAD) {
    for (const action of [ASSIGN, MOVE]) {
      if (trigger === "lead.won" && action === MOVE) continue;
      it(`${trigger} + ${action.type} is refused`, () => {
        const r = createAutomationRuleSchema.safeParse(rule(trigger, [WARN, action]));
        expect(r.success).toBe(false);
      });
    }
  }

  it("#2769 — lead.won + create_or_move_lead passes, and passes ONLY him", () => {
    expect(
      createAutomationRuleSchema.safeParse(rule("lead.won", [WARN, MOVE])).success,
      "sem abrir a porta, a regra 'ganhou → pós-venda' é impossível de configurar e a #2769 não acontece",
    ).toBe(true);

    for (const trigger of GATILHOS_DO_TRIGGER_DE_LEAD) {
      if (trigger !== "lead.won") {
        expect(
          createAutomationRuleSchema.safeParse(rule(trigger, [MOVE])).success,
          `create_or_move_lead tem de seguir fora de ${trigger}`,
        ).toBe(false);
      }
      expect(
        createAutomationRuleSchema.safeParse(rule(trigger, [ASSIGN])).success,
        `assign_owner tem de seguir fora de ${trigger}`,
      ).toBe(false);
    }
  });

  it("the PATCH that brings trigger and actions together is refused", () => {
    expect(updateAutomationRuleSchema.safeParse({ trigger_event: "lead.assigned", actions: [ASSIGN] }).success).toBe(false);
  });


  it("lead.won + call_webhook passes", () => {
    expect(createAutomationRuleSchema.safeParse(rule("lead.won", [WARN])).success).toBe(true);
  });
  it("lead.stage_changed + assign_owner keeps passing (handler marks the cause)", () => {
    expect(createAutomationRuleSchema.safeParse(rule("lead.stage_changed", [ASSIGN])).success).toBe(true);
  });
});

describe("PATCH route: partial PATCH is checked against the recorded rule", () => {
  function patch(body: unknown) {
    return PATCH(
      new NextRequest(`https://crm.exemplo/api/v1/automation-rules/${RULE}`, {
        method: "PATCH",
        body: JSON.stringify(body),
      }),
      { params: Promise.resolve({ id: RULE }) },
    );
  }

  beforeEach(() => {
    deps.atualizou = false;
  });

  it("changing only the trigger of a rule that assigns to lead.assigned is rejected", async () => {
    deps.gravada = { id: RULE, trigger_event: "lead.created", actions: [ASSIGN] };
    const response = await patch({ trigger_event: "lead.assigned" });
    expect(response.status).toBe(400);
    expect(deps.atualizou).toBe(false);
  });

  it("changing only the actions of a lead.lost rule to move is refused", async () => {


    deps.gravada = { id: RULE, trigger_event: "lead.lost", actions: [WARN] };
    const response = await patch({ actions: [MOVE] });
    expect(response.status).toBe(400);
    expect(deps.atualizou).toBe(false);
  });

  it("control: rename a lead.won rule that only warns passes", async () => {
    deps.gravada = { id: RULE, trigger_event: "lead.won", actions: [WARN] };
    const response = await patch({ name: "Avisa o ERP" });
    expect(response.status).toBe(200);
    expect(deps.atualizou).toBe(true);
  });
});

describe("engine: rule that arrived outside the schema does not rewrite the lead", () => {
  function databaseWithRule(trigger_event: string, actions: unknown[]) {
    const runs: Array<Record<string, unknown>> = [];
    const admin = {
      from(table: string) {
        let inserida: Record<string, unknown> | null = null;
        const data = () =>
          table === "automation_rules"
            ? [{ id: RULE, name: "r", conditions: [], actions, trigger_event, run_count: 0 }]
            : table === "crm_leads"
              ? [{ id: LEAD, organization_id: ORG, contact_id: null }]
              : [];
        const chain = {
          select: () => chain,
          eq: () => chain,
          order: () => chain,
          update: () => chain,
          insert: (row: Record<string, unknown>) => {
            inserida = { id: UUID, ...row };
            if (table === "automation_rule_runs") runs.push(inserida);
            return chain;
          },
          maybeSingle: async () => ({ data: inserida ?? data()[0] ?? null, error: null }),
          single: async () => ({ data: inserida ?? data()[0] ?? null, error: null }),
          then: (ok: (v: unknown) => unknown) => Promise.resolve({ data: data(), error: null }).then(ok),
        };
        return chain;
      },
    };
    return { admin, runs };
  }

  function event(event_type: string): EventRow {
    return {
      id: "66666666-6666-4666-8666-666666666666",
      organization_id: ORG,
      event_type,
      entity_kind: "lead",
      entity_id: LEAD,
      payload: { lead_id: LEAD },
      metadata: {},
      created_at: new Date().toISOString(),
    } as unknown as EventRow;
  }

  beforeEach(() => {
    deps.executar.mockClear();
  });

  it("lead.assigned → assign_owner is skipped, and the neighboring action runs", async () => {
    const { admin, runs } = databaseWithRule("lead.assigned", [ASSIGN, WARN]);
    await runAutomationForEvent(admin as never, event("lead.assigned"));
    expect(deps.executar).toHaveBeenCalledTimes(1);
    expect(deps.executar.mock.calls[0]?.[1]).toEqual(WARN.config);
    const result = runs[0]?.actions_result as Array<{ type: string; status: string; error?: string }>;
    expect(result[0]).toMatchObject({ type: "assign_owner", status: "skipped", error: "acao_fecharia_laco" });
  });

  it("#2769 — lead.won → create_or_move_lead RODA: is the continuation for after-sales", async () => {
    const { admin } = databaseWithRule("lead.won", [MOVE]);
    await runAutomationForEvent(admin as never, event("lead.won"));
    expect(deps.executar, "a regra 'ganhou → pós-venda' tem de chegar à ação").toHaveBeenCalledTimes(1);
    expect(deps.executar.mock.calls[0]?.[1]).toEqual(MOVE.config);
  });
});
