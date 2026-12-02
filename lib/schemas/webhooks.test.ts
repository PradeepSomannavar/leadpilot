import { describe, it, expect } from "vitest";
import {
  createWebhookSourceSchema,
  updateWebhookSourceSchema,
  createAutomationRuleSchema,
  updateAutomationRuleSchema,
  conditionSchema,
  condicoesQueSoExistemNoNegocioAlterado,
  MENSAGEM_DO_CAMPO_ALTERADO_FORA_DO_GATILHO,
} from "./webhooks";
import {
  conditionsSchema,
  RECUSAS_DA_CONDICAO_DO_CAMPO_ALTERADO,
  validarCondicaoDoCampoAlterado,
} from "@/lib/automation/conditions";

const UUID = "11111111-1111-4111-8111-111111111111";
const UUID2 = "22222222-2222-4222-8222-222222222222";

describe("createWebhookSourceSchema", () => {
  it("accepts a valid payload", () => {
    const r = createWebhookSourceSchema.safeParse({
      name: "Landing page X",
      default_pipeline_id: UUID,
      default_stage_id: UUID2,
    });
    expect(r.success).toBe(true);
  });

  it("rejects empty name", () => {
    const r = createWebhookSourceSchema.safeParse({
      name: "",
      default_pipeline_id: UUID,
      default_stage_id: UUID2,
    });
    expect(r.success).toBe(false);
  });

  it("rejects non-uuid default_pipeline_id", () => {
    const r = createWebhookSourceSchema.safeParse({
      name: "X",
      default_pipeline_id: "not-uuid",
      default_stage_id: UUID2,
    });
    expect(r.success).toBe(false);
  });

  it("rejects secret shorter than 16 chars", () => {
    const r = createWebhookSourceSchema.safeParse({
      name: "X",
      default_pipeline_id: UUID,
      default_stage_id: UUID2,
      secret: "short",
    });
    expect(r.success).toBe(false);
  });
});

describe("createAutomationRuleSchema", () => {
  it("accepts a happy path with one action of each type", () => {
    const base = {
      name: "Regra 1",
      trigger_event: "lead.created" as const,
      conditions: [],
    };
    const actionCases = [
      { type: "create_or_move_lead", config: { pipeline_id: UUID, stage_id: UUID2 } },
      { type: "send_whatsapp_message", config: { channel_session_id: UUID, template: "Hi!" } },
      { type: "add_tag", config: { tags: ["vip"] } },
      { type: "assign_owner", config: { user_id: UUID } },
      { type: "call_webhook", config: { url: "https://example.com/hook" } },
      { type: "start_message_flow", config: { flow_pointer_id: UUID } },
    ];
    for (const action of actionCases) {
      const r = createAutomationRuleSchema.safeParse({ ...base, actions: [action] });
      expect(r.success).toBe(true);
    }
  });

  it("rejects trigger_event outside the enum", () => {
    const r = createAutomationRuleSchema.safeParse({
      name: "Rule",
      trigger_event: "lead.deleted",
      actions: [{ type: "add_tag", config: { tags: ["x"] } }],
    });
    expect(r.success).toBe(false);
  });

  it("rejects empty actions array", () => {
    const r = createAutomationRuleSchema.safeParse({
      name: "Rule",
      trigger_event: "lead.created",
      actions: [],
    });
    expect(r.success).toBe(false);
  });

  it("rejects start_message_flow without uuid pointer", () => {
    const r = createAutomationRuleSchema.safeParse({
      name: "Rule",
      trigger_event: "lead.created",
      actions: [{ type: "start_message_flow", config: { flow_pointer_id: "not-uuid" } }],
    });
    expect(r.success).toBe(false);
  });

  it("start_message_flow keeps replace_live_flow (boolean) and refuses anything else", () => {
    const rule = (config: Record<string, unknown>) =>
      createAutomationRuleSchema.safeParse({
        name: "Rule",
        trigger_event: "lead.created",
        actions: [{ type: "start_message_flow", config }],
      });
    const r = rule({ flow_pointer_id: UUID, replace_live_flow: true });
    expect(r.success).toBe(true);
    if (r.success) {
      expect(r.data.actions[0]!.config).toEqual({ flow_pointer_id: UUID, replace_live_flow: true });
    }
    expect(rule({ flow_pointer_id: UUID, replace_live_flow: "sim" }).success).toBe(false);
  });

  it("rejects an action of unknown type", () => {
    const r = createAutomationRuleSchema.safeParse({
      name: "Rule",
      trigger_event: "lead.created",
      actions: [{ type: "delete_lead", config: {} }],
    });
    expect(r.success).toBe(false);
  });

  it("strips is_active on create even if sent", () => {
    const r = createAutomationRuleSchema.safeParse({
      name: "Rule",
      trigger_event: "lead.created",
      actions: [{ type: "add_tag", config: { tags: ["x"] } }],
      is_active: true,
    });
    expect(r.success).toBe(true);
    if (r.success) {
      expect("is_active" in r.data).toBe(false);
    }
  });
});

describe("conditionSchema", () => {
  it("Rejects unknown operators; #2727 expanded the set", () => {
    const r = conditionSchema.safeParse({ field: "status", op: "regex", value: "won" });
    expect(r.success).toBe(false);
  });

  it("Accepts new #2727 operators", () => {
    for (const op of ["not_contains", "is_empty", "is_not_empty", "gt", "gte", "lt", "lte"]) {
      expect(conditionSchema.safeParse({ field: "status", op, value: "won" }).success).toBe(true);
    }
  });

  it("accepts a valid condition", () => {
    const r = conditionSchema.safeParse({ field: "status", op: "eq", value: "won" });
    expect(r.success).toBe(true);
  });
});

describe("conditionsSchema (#2727)", () => {
  const row = { field: "status", op: "eq", value: "won" };

  it("Accepts the simple list stored before this change", () => {
    expect(conditionsSchema.safeParse([row]).success).toBe(true);
    expect(conditionsSchema.safeParse([]).success).toBe(true);
  });

  it("Accepts all and any objects", () => {
    expect(conditionsSchema.safeParse({ all: [row] }).success).toBe(true);
    expect(conditionsSchema.safeParse({ any: [row] }).success).toBe(true);
  });

  it("REJECTS nested groups; only TOP-level groups are allowed", () => {
    expect(conditionsSchema.safeParse({ all: [row, { any: [row] }] }).success).toBe(false);
    expect(conditionsSchema.safeParse({ any: [{ all: [row] }] }).success).toBe(false);
    expect(conditionsSchema.safeParse({ any: [row, row] }).success).toBe(true);
  });

  it("Rejects all and any in the SAME group; only one combiner", () => {
    expect(conditionsSchema.safeParse({ all: [row], any: [row] }).success).toBe(false);
  });

  it("Rejects unknown operators INSIDE groups", () => {
    const r = conditionsSchema.safeParse({ any: [{ field: "a", op: "regex", value: "x" }] });
    expect(r.success).toBe(false);
  });

  it("The cap is 10 at the TOP in both formats, not 50 per level", () => {
    const n = (howMany: number) => Array.from({ length: howMany }, () => row);
    expect(conditionsSchema.safeParse(n(10)).success).toBe(true);
    expect(conditionsSchema.safeParse(n(11)).success).toBe(false);
    expect(conditionsSchema.safeParse({ any: n(10) }).success).toBe(true);
    expect(conditionsSchema.safeParse({ any: n(11) }).success).toBe(false);
    expect(conditionsSchema.safeParse({ all: n(11) }).success).toBe(false);
  });
});

describe("updateAutomationRuleSchema", () => {
  it("accepts {is_active: true} alone", () => {
    const r = updateAutomationRuleSchema.safeParse({ is_active: true });
    expect(r.success).toBe(true);
  });
});


describe("#1612: outcome triggers and owner opt-in", () => {
  it("Accepts appointment.completed and appointment.no_show as trigger_event", () => {
    for (const trigger_event of ["appointment.completed", "appointment.no_show"] as const) {
      const r = createAutomationRuleSchema.safeParse({
        name: "Aviso de desfecho",
        trigger_event,
        actions: [{ type: "call_webhook", config: { url: "https://example.com/hook" } }],
      });
      expect(r.success, trigger_event).toBe(true);
    }
  });

  it("call_webhook accepts boolean include_owner", () => {
    const r = createAutomationRuleSchema.safeParse({
      name: "Rule",
      trigger_event: "appointment.created",
      actions: [
        { type: "call_webhook", config: { url: "https://example.com/hook", include_owner: true } },
      ],
    });
    expect(r.success).toBe(true);
  });

  it("Rejects nonboolean include_owner; malformed opt-in is not consent", () => {
    const r = createAutomationRuleSchema.safeParse({
      name: "Rule",
      trigger_event: "appointment.created",
      actions: [
        { type: "call_webhook", config: { url: "https://example.com/hook", include_owner: "sim" } },
      ],
    });
    expect(r.success).toBe(false);
  });
});


describe("form source AI authorization configuration", () => {
  it("allows renaming an existing source and trims outer whitespace", () => {
    expect(updateWebhookSourceSchema.parse({ name: "  Campanha de Sites  " })).toEqual({
      name: "Campanha de Sites",
    });
    expect(updateWebhookSourceSchema.safeParse({ name: "   " }).success).toBe(false);
  });

  it("accepts a boolean on update and rejects coercion", () => {
    expect(updateWebhookSourceSchema.parse({ authorize_ai_on_capture: true })).toEqual({ authorize_ai_on_capture: true });
    expect(updateWebhookSourceSchema.safeParse({ authorize_ai_on_capture: "true" }).success).toBe(false);
  });
  it("creation keeps authorization off until explicit source configuration", () => {
    expect(createWebhookSourceSchema.parse({ name: "Synthetic", default_pipeline_id: UUID, default_stage_id: UUID2, authorize_ai_on_capture: true })).not.toHaveProperty("authorize_ai_on_capture");
  });
});

describe("assign_owner: fixed attendant or round-robin", () => {
  const ruleLocal = (actions: unknown[]) =>
    createAutomationRuleSchema.safeParse({ name: "Rotation", trigger_event: "lead.created", actions });
  const roundRobin = (queue: unknown[]) => ({ type: "assign_owner", config: { modo: "rodizio", fila: queue } });

  it("Existing user_id format remains valid without an invented mode", () => {
    const r = ruleLocal([{ type: "assign_owner", config: { user_id: UUID } }]);
    expect(r.success).toBe(true);
    expect(r.success && r.data.actions[0]?.config).toEqual({ user_id: UUID });
  });

  it("Accepts an ordered queue with pauses", () => {
    const queueLocal = [{ user_id: UUID, pausado: false }, { user_id: UUID2, pausado: true }];
    const r = ruleLocal([roundRobin(queueLocal)]);
    expect(r.success).toBe(true);
    expect(r.success && r.data.actions[0]?.config).toEqual({ modo: "rodizio", fila: queueLocal });
  });

  it("Rejects empty queues, duplicate people and unknown modes, naming the field", () => {
    const empty = ruleLocal([roundRobin([])]);
    expect(empty.success).toBe(false);
    expect(empty.error?.issues[0]?.path).toEqual(["actions", 0, "config", "fila"]);

    const repeated = ruleLocal([roundRobin([{ user_id: UUID, pausado: false }, { user_id: UUID, pausado: true }])]);
    expect(repeated.success).toBe(false);
    expect(repeated.error?.issues[0]?.path).toEqual(["actions", 0, "config", "fila", 1, "user_id"]);

    expect(ruleLocal([{ type: "assign_owner", config: { modo: "sorteio", user_id: UUID } }]).success).toBe(false);
  });

  it("A rule permits at most one round-robin, never inside ai_decide", () => {
    const queueLocal2 = [{ user_id: UUID, pausado: false }];
    expect(ruleLocal([roundRobin(queueLocal2), roundRobin(queueLocal2)]).success).toBe(false);
    expect(ruleLocal([roundRobin(queueLocal2), { type: "assign_owner", config: { user_id: UUID2 } }]).success).toBe(true);
    const insideOfAi = ruleLocal([
      {
        type: "ai_decide",
        config: {
          custo_de_token: true,
          instrucao: "Choose",
          opcoes: [
            { id: "a", rotulo: "A", acao: roundRobin(queueLocal2) },
            { id: "b", rotulo: "B", acao: { type: "add_tag", config: { tags: ["x"] } } },
          ],
        },
      },
    ]);
    expect(insideOfAi.success).toBe(false);
    const patch = updateAutomationRuleSchema.safeParse({ actions: [roundRobin(queueLocal2), roundRobin(queueLocal2)] });
    expect(patch.success).toBe(false);
  });

  it("Customer handoff is opt-in; absent keys preserve stored configuration", () => {
    const r = ruleLocal([{ type: "assign_owner", config: { user_id: UUID } }]);
    expect(r.success).toBe(true);
    expect(r.success && r.data.actions[0]?.config).toEqual({ user_id: UUID });
  });

  it("Accepts both checkboxes and returns them unchanged", () => {
    const r = ruleLocal([{ type: "assign_owner", config: { user_id: UUID, contato: true, conversas: true } }]);
    expect(r.success).toBe(true);
    expect(r.success && r.data.actions[0]?.config).toEqual({ user_id: UUID, contato: true, conversas: true });

    const onlyContact = ruleLocal([{ type: "assign_owner", config: { user_id: UUID, contato: true } }]);
    expect(onlyContact.success && onlyContact.data.actions[0]?.config).toEqual({ user_id: UUID, contato: true });
  });

  it("Rejects nonboolean values and identifies the checkbox", () => {
    const r = ruleLocal([{ type: "assign_owner", config: { user_id: UUID, conversas: "sim" } }]);
    expect(r.success).toBe(false);
    expect(r.error?.issues[0]?.path).toEqual(["actions", 0, "config", "conversas"]);
  });

  it("Round-robin discards checkboxes because the database decides turns", () => {
    const queueLocal3 = [{ user_id: UUID, pausado: false }];
    const r = ruleLocal([{ type: "assign_owner", config: { modo: "rodizio", fila: queueLocal3, contato: true, conversas: true } }]);
    expect(r.success).toBe(true);
    expect(r.success && r.data.actions[0]?.config).toEqual({ modo: "rodizio", fila: queueLocal3 });
  });
});

describe("trigger_config.uma_vez_por_contato accepts only enabled/disabled", () => {
  const create = (trigger_config: Record<string, unknown>) =>
    createAutomationRuleSchema.safeParse({
      name: "Boas-vindas",
      trigger_event: "lead.created",
      conditions: [],
      actions: [{ type: "add_tag", config: { tags: ["novo"] } }],
      trigger_config,
    });

  it("Accepts enabled, disabled and missing keys with previous behavior", () => {
    expect(create({ uma_vez_por_contato: true }).success).toBe(true);
    expect(create({ uma_vez_por_contato: false }).success).toBe(true);
    expect(create({}).success).toBe(true);
    expect(create({ uma_vez_por_contato: null }).success).toBe(true);
  });

  it("Rejects strings and numbers, identifying the key", () => {
    const text = create({ uma_vez_por_contato: "sim" });
    expect(text.success).toBe(false);
    expect(text.error?.issues[0]?.path).toEqual(["trigger_config", "uma_vez_por_contato"]);
    expect(text.error?.issues[0]?.message).toBe(
      "The “once per contact” option only accepts on or off.",
    );

    const number = create({ uma_vez_por_contato: 1 });
    expect(number.success).toBe(false);
    expect(number.error?.issues[0]?.path).toEqual(["trigger_config", "uma_vez_por_contato"]);
  });

  it("PATCH follows the same rules", () => {
    expect(updateAutomationRuleSchema.safeParse({ trigger_config: { uma_vez_por_contato: true } }).success).toBe(true);
    const invalid = updateAutomationRuleSchema.safeParse({ trigger_config: { uma_vez_por_contato: "1" } });
    expect(invalid.success).toBe(false);
    expect(invalid.error?.issues[0]?.path).toEqual(["trigger_config", "uma_vez_por_contato"]);
  });
});

describe("#1749: changed-field condition and deal-updated trigger", () => {
  const changed = (value: string) => ({ field: "event.fields", op: "campo_alterado" as const, value });
  const ruleLocal2 = (trigger_event: string, conditions: unknown) =>
    createAutomationRuleSchema.safeParse({
      name: "Data prevista mudou",
      trigger_event,
      conditions,
      actions: [{ type: "add_tag", config: { tags: ["x"] } }],
    });

  it("Creation accepts the condition for lead.updated", () => {
    expect(ruleLocal2("lead.updated", [changed("expected_close_date")]).success).toBe(true);
  });

  it("Creation rejects the condition on other triggers, including inside groups", () => {
    for (const conditions of [
      [changed("expected_close_date")],
      { any: [{ field: "lead.title", op: "eq", value: "x" }, changed("title")] },
    ]) {
      const r = ruleLocal2("lead.created", conditions);
      expect(r.success).toBe(false);
      expect(r.error?.issues.map((i) => i.message)).toContain(MENSAGEM_DO_CAMPO_ALTERADO_FORA_DO_GATILHO);
    }
  });

  it("Merged PATCH rejects changing the trigger with an existing incompatible condition", () => {
    const storedItems = { all: [changed("expected_close_date")] };
    expect(condicoesQueSoExistemNoNegocioAlterado("lead.created", storedItems)).toHaveLength(1);
    expect(condicoesQueSoExistemNoNegocioAlterado("lead.created", [changed("title")])).toHaveLength(1);
    expect(condicoesQueSoExistemNoNegocioAlterado("lead.updated", storedItems)).toEqual([]);
    expect(condicoesQueSoExistemNoNegocioAlterado("lead.created", [{ field: "lead.title", op: "eq", value: "x" }])).toEqual([]);
    expect(condicoesQueSoExistemNoNegocioAlterado("lead.created", undefined)).toEqual([]);
  });

  it("Value must be a closed-list deal field, never free text", () => {
    expect(validarCondicaoDoCampoAlterado(changed("expected_close_date"))).toBeNull();
    expect(validarCondicaoDoCampoAlterado(changed("custom_fields"))).toBeNull();
    expect(validarCondicaoDoCampoAlterado(changed("data_prevista"))).toBe(
      RECUSAS_DA_CONDICAO_DO_CAMPO_ALTERADO.campoDesconhecido,
    );
    expect(validarCondicaoDoCampoAlterado(changed("updated_at"))).toBe(
      RECUSAS_DA_CONDICAO_DO_CAMPO_ALTERADO.campoDesconhecido,
    );
    expect(validarCondicaoDoCampoAlterado(changed("  "))).toBe(RECUSAS_DA_CONDICAO_DO_CAMPO_ALTERADO.semCampo);
    expect(validarCondicaoDoCampoAlterado({ field: "lead.title", op: "campo_alterado", value: "title" })).toBe(
      RECUSAS_DA_CONDICAO_DO_CAMPO_ALTERADO.campo,
    );
    expect(validarCondicaoDoCampoAlterado({ field: "lead.title", op: "eq", value: "x" })).toBeNull();
    expect(conditionSchema.safeParse(changed("data_prevista")).success).toBe(false);
  });
});
