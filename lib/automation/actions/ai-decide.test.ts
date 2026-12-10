import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/agent-engine/agent/action-decision", () => ({ decideAction: vi.fn() }));


vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));


vi.mock("@/app/api/v1/leads/_handler", () => ({
  moveLeadHandler: vi.fn(async (_sb: unknown, _ctx: unknown, id: string) => ({ id })),
  createLeadHandler: vi.fn(),
}));
vi.mock("@/lib/customer-service/automation-source", () => ({ originFromAutomationEvent: vi.fn(async () => null) }));

import { runAutomationForEvent } from "@/lib/automation/engine";
import { getAction } from "@/lib/automation/actions";
import type { ActionCtx } from "@/lib/automation/types";
import { decideAction } from "@/lib/agent-engine/agent/action-decision";
import { createAutomationRuleSchema } from "@/lib/schemas/webhooks";
import type { EventRow } from "@/lib/event-log/dispatcher";

import { moveLeadHandler } from "@/app/api/v1/leads/_handler";
import type { HandlerCtx } from "@/lib/api/handlers/types";

import "@/lib/automation/actions/add-tag";
import "@/lib/automation/actions/ai-decides";
import "@/lib/automation/actions/create-or-move-lead";

const decide = vi.mocked(decideAction);
const move = vi.mocked(moveLeadHandler);

const ORG = "11111111-1111-4111-8111-111111111111";
const RULE = "22222222-2222-4222-8222-222222222222";
const LEAD = "33333333-3333-4333-8333-333333333333";


const AI_DECIDE = {
  type: "ai_decide",
  config: {
    custo_de_token: true,
    instrucao: "Se demonstrou interesse em parcelamento, marque como quente; do contrário, agende o retorno.",
    opcoes: [
      {
        id: "quente",
        rotulo: "Marcar como quente",
        acao: { type: "add_tag", config: { tags: ["quente"] } },
      },
      {
        id: "retorno",
        rotulo: "Criar tarefa de retorno",
        acao: {
          type: "create_task",
          config: { titulo: "Retorno: {{contact.name}}", vence_em_dias: 2, atribuir_a: "dono_do_lead", prioridade: "high" },
        },
      },
    ],
  },
};

const ADD_TAG = { type: "add_tag", config: { tags: ["avaliando"] } };

function rule(actions: unknown[], triggerEvent = "message.received") {
  return { name: "Regra de teste", trigger_event: triggerEvent, conditions: [], actions };
}

function ctx(context: Record<string, unknown>, admin?: ActionCtx["admin"]): ActionCtx {
  return {
    admin: admin ?? ({} as ActionCtx["admin"]),
    organizationId: ORG,
    ruleId: RULE,
    ruleName: "Regra de teste",
    requestId: "evt-1",
    event: event(),
    context,
  };
}

function event(): EventRow {
  return {
    id: "evt-1",
    organization_id: ORG,
    event_type: "lead.created",
    entity_kind: "crm_lead",
    entity_id: LEAD,
    payload: {},
    metadata: {},
    consumed_by: [],
    attempts: 0,
  };
}

interface AdminFake {
  admin: ActionCtx["admin"];
  inserts: Array<{ table: string; data: Record<string, unknown> }>;
  updates: Array<{ table: string; data: Record<string, unknown> }>;
  rpcs: Array<{ fn: string; args: Record<string, unknown> }>;
}

function adminFake(options: { rules?: unknown[]; lead?: Record<string, unknown> | null } = {}): AdminFake {
  const record: AdminFake = { admin: null as unknown as ActionCtx["admin"], inserts: [], updates: [], rpcs: [] };

  const list = (table: string, mode: string, data: Record<string, unknown> | null) => {
    if (table === "automation_rules" && mode === "select") return { data: options.rules ?? [], error: null };
    if (mode === "insert") {
      record.inserts.push({ table, data: data ?? {} });
      return { error: null };
    }
    if (mode === "update") {
      record.updates.push({ table, data: data ?? {} });
      return { error: null };
    }
    return { data: [], error: null };
  };

  const unique = (table: string, mode: string, data: Record<string, unknown> | null) => {
    if (table === "automation_rule_runs" && mode === "insert") {
      record.inserts.push({ table, data: data ?? {} });
      return { data: { id: "run-1" }, error: null };
    }
    if (table === "automation_rules" && mode === "select") return { data: { run_count: 7 }, error: null };
    if (table === "crm_leads" && mode === "select") return { data: options.lead ?? null, error: null };
    return { data: null, error: null };
  };

  record.admin = {
    from(table: string) {
      let mode: "select" | "insert" | "update" = "select";
      let payload: Record<string, unknown> | null = null;
      const builder: Record<string, unknown> = {};
      builder.select = () => builder;
      builder.insert = (d: Record<string, unknown>) => {
        mode = "insert";
        payload = d;
        return builder;
      };
      builder.update = (d: Record<string, unknown>) => {
        mode = "update";
        payload = d;
        return builder;
      };
      builder.eq = () => builder;
      builder.order = () => builder;
      builder.maybeSingle = async () => unique(table, mode, payload);
      builder.then = (onF: (v: unknown) => unknown, onR: (e: unknown) => unknown) =>
        Promise.resolve(list(table, mode, payload)).then(onF, onR);
      return builder;
    },
    rpc: async (fn: string, args: Record<string, unknown>) => {
      record.rpcs.push({ fn, args });


      if (fn === "fn_lead_adicionar_etiquetas" && options.lead) {
        const before = (options.lead.tags as string[] | undefined) ?? [];
        const added = [...new Set(args.p_etiquetas as string[])].filter((t) => !before.includes(t));
        return { data: { tags: [...before, ...added], adicionadas: added }, error: null };
      }
      return { data: null, error: null };
    },
  } as unknown as ActionCtx["admin"];

  return record;
}

const executor = () => getAction("ai_decide")!;

const HYDRATED_LEAD = { id: LEAD, contact_id: null, tags: [] as string[] };

beforeEach(() => {
  decide.mockReset();
  move.mockClear();
});

describe("schema: ai_decide is optional and declared", () => {
  it("rules WITHOUT ai_decide still pass unchanged", () => {
    const withoutAi = createAutomationRuleSchema.safeParse(rule([ADD_TAG]));
    expect(withoutAi.success).toBe(true);



    const withAi = createAutomationRuleSchema.safeParse(rule([ADD_TAG, AI_DECIDE]));
    expect(withAi.success).toBe(true);
  });

  it("token cost requires EXPLICIT acknowledgment in the schema", () => {
    const withoutRecord = structuredClone(AI_DECIDE);
    delete (withoutRecord.config as Record<string, unknown>).custo_de_token;
    expect(createAutomationRuleSchema.safeParse(rule([withoutRecord])).success).toBe(false);

    const recordFake = structuredClone(AI_DECIDE);
    (recordFake.config as Record<string, unknown>).custo_de_token = false;
    expect(createAutomationRuleSchema.safeParse(rule([recordFake])).success).toBe(false);

    expect(createAutomationRuleSchema.safeParse(rule([AI_DECIDE])).success).toBe(true);
  });

  it("FINITE set: 2 to 6 options, unique IDs and ONE fixed target action per option", () => {
    const withOptions = (options: unknown[]) => {
      const action = structuredClone(AI_DECIDE);
      (action.config as Record<string, unknown>).opcoes = options;
      return createAutomationRuleSchema.safeParse(rule([action])).success;
    };
    const one = (n: number) =>
      Array.from({ length: n }, (_, i) => ({
        id: `op-${i}`,
        rotulo: `Opção ${i}`,
        acao: { type: "add_tag", config: { tags: ["x"] } },
      }));

    expect(withOptions(one(1)), "uma opção não é decisão").toBe(false);
    expect(withOptions(one(6))).toBe(true);
    expect(withOptions(one(7)), "conjunto tem que ser finito").toBe(false);

    const duplicate = [
      ...one(2).slice(0, 1),
      { id: "op-0", rotulo: "Outra com o mesmo id", acao: { type: "add_tag", config: { tags: ["y"] } } },
    ];
    expect(withOptions(duplicate), "id repetido executaria a opção errada").toBe(false);

    const targetUnknown = [
      ...one(1),
      { id: "op-x", rotulo: "Ação inexistente", acao: { type: "explodir_tudo", config: {} } },
    ];
    expect(withOptions(targetUnknown), "só ação que o motor já conhece").toBe(false);

    const targetRecursive = [
      ...one(1),
      { id: "op-y", rotulo: "Decidir de novo", acao: { type: "ai_decide", config: AI_DECIDE.config } },
    ];
    expect(withOptions(targetRecursive), "ai_decide não pode escolher a si mesma").toBe(false);
  });
});

describe("execution: the choice becomes the target action", () => {
  it("a valid choice runs the option's target action through the real add_tag registry", async () => {
    decide.mockResolvedValue({ ok: true, escolha: "quente" });
    const fake = adminFake({ lead: { id: LEAD, contact_id: null, tags: [] } });

    const result = await executor().execute(ctx({ lead: { id: LEAD, contact_id: null, tags: [] } }, fake.admin), AI_DECIDE.config);

    expect(result.type).toBe("ai_decide");
    expect(result.status).toBe("success");
    expect(result.detail).toMatchObject({ escolha: "quente", acao_alvo: "add_tag", added: ["quente"] });

    expect(
      fake.rpcs.some((r) => r.fn === "fn_lead_adicionar_etiquetas" && (r.args.p_etiquetas as string[]).includes("quente")),
    ).toBe(true);
    expect(fake.rpcs.some((r) => r.fn === "emit_event")).toBe(true);
  });

  it("an INVALID response executes nothing and records the reason", async () => {
    decide.mockResolvedValue({ ok: false, motivo: "escolha_fora_do_conjunto" });
    const fake = adminFake({ lead: { id: LEAD, contact_id: null, tags: [] } });

    const result = await executor().execute(ctx({ lead: { id: LEAD, contact_id: null, tags: [] } }, fake.admin), AI_DECIDE.config);

    expect(result).toEqual({
      type: "ai_decide",
      status: "failed",
      error: "escolha_fora_do_conjunto",
      detail: { reason: "escolha_fora_do_conjunto" },
    });
    expect(fake.updates).toEqual([]);
    expect(fake.rpcs).toEqual([]);
  });

  it("an unreadable response without JSON also executes nothing", async () => {


    decide.mockResolvedValue({ ok: false, motivo: "sem_json" });
    const fake = adminFake({ lead: { id: LEAD, contact_id: null, tags: [] } });

    const result = await executor().execute(ctx({ lead: { id: LEAD, contact_id: null, tags: [] } }, fake.admin), AI_DECIDE.config);

    expect(result.status).toBe("failed");
    expect(result.detail).toEqual({ reason: "sem_json" });
    expect(fake.rpcs).toEqual([]);
  });

  it("model errors execute nothing and preserve the cause in the run", async () => {
    decide.mockRejectedValue(new Error("orçamento mensal de IA da organização atingido"));
    const fake = adminFake({ lead: { id: LEAD, contact_id: null, tags: [] } });

    const result = await executor().execute(ctx({ lead: { id: LEAD, contact_id: null, tags: [] } }, fake.admin), AI_DECIDE.config);

    expect(result.status).toBe("failed");
    expect(result.error).toContain("orçamento mensal");
    expect(fake.rpcs).toEqual([]);
  });

  it("without token-cost acknowledgment, the AI is not called", async () => {
    const withoutCost = structuredClone(AI_DECIDE);
    delete (withoutCost.config as Record<string, unknown>).custo_de_token;



    const fake = adminFake({ lead: { id: LEAD, contact_id: null, tags: [] } });
    const result = await executor().execute(ctx({ lead: { id: LEAD, contact_id: null, tags: [] } }, fake.admin), withoutCost.config);

    expect(result).toEqual({
      type: "ai_decide",
      status: "skipped",
      detail: { reason: "custo_de_token_nao_registrado" },
    });
    expect(decide).not.toHaveBeenCalled();
  });
});

describe("engine: runAutomationForEvent", () => {
  it("executes the choice and records the run with the choice and target action", async () => {
    decide.mockResolvedValue({ ok: true, escolha: "quente" });
    const fake = adminFake({ rules: [{ id: RULE, name: "Regra de teste", conditions: [], actions: [AI_DECIDE] }], lead: HYDRATED_LEAD });

    const result = await runAutomationForEvent(fake.admin, event());

    expect(result.status).toBe("ok");
    const run = fake.inserts.find((i) => i.table === "automation_rule_runs");
    expect(run, "o run não foi gravado").toBeDefined();
    expect(run!.data.status).toBe("success");
    expect((run!.data.actions_result as Array<Record<string, unknown>>)[0]).toMatchObject({
      type: "ai_decide",
      status: "success",
      detail: { escolha: "quente", acao_alvo: "add_tag" },
    });
    expect(fake.rpcs.some((r) => r.fn === "emit_event"), "a ação-alvo não executou").toBe(true);
  });

  it("rules WITHOUT ai_decide run unchanged, returning the fixed action result", async () => {
    const fake = adminFake({ rules: [{ id: RULE, name: "Regra de teste", conditions: [], actions: [ADD_TAG] }], lead: HYDRATED_LEAD });

    const result = await runAutomationForEvent(fake.admin, event());

    expect(result.status).toBe("ok");
    const run = fake.inserts.find((i) => i.table === "automation_rule_runs");
    expect(run!.data.status).toBe("success");
    expect((run!.data.actions_result as Array<Record<string, unknown>>)[0]).toMatchObject({
      type: "add_tag",
      status: "success",
    });
    expect(decide, "regra fixa não pode chamar a IA").not.toHaveBeenCalled();
    expect(fake.rpcs.some((r) => r.fn === "emit_event")).toBe(true);
  });

  it("invalid engine choice: nothing executes and the run stores the reason", async () => {
    decide.mockResolvedValue({ ok: false, motivo: "escolha_fora_do_conjunto" });
    const fake = adminFake({ rules: [{ id: RULE, name: "Regra de teste", conditions: [], actions: [AI_DECIDE] }], lead: HYDRATED_LEAD });

    const result = await runAutomationForEvent(fake.admin, event());

    expect(result.status).toBe("ok");
    const run = fake.inserts.find((i) => i.table === "automation_rule_runs");
    expect(run!.data.status).toBe("failed");
    expect((run!.data.actions_result as Array<Record<string, unknown>>)[0]).toMatchObject({
      type: "ai_decide",
      status: "failed",
      detail: { reason: "escolha_fora_do_conjunto" },
    });


    expect(fake.updates.filter((u) => u.table === "crm_leads"), "a ação-alvo não pode ter rodado").toEqual([]);
    expect(fake.rpcs).toEqual([]);
  });
});

describe("infinite-loop prevention for the new step (#1528)", () => {
  const PIPELINE = "44444444-4444-4444-8444-444444444444";
  const STAGE = "55555555-5555-4555-8555-555555555555";

  const AI_DECIDE_MOVE = {
    type: "ai_decide",
    config: {
      custo_de_token: true,
      instrucao: "Se quer parcelar, leva para Negociação; senão, etiqueta.",
      opcoes: [
        { id: "mover", rotulo: "Levar para Negociação", acao: { type: "create_or_move_lead", config: { pipeline_id: PIPELINE, stage_id: STAGE } } },
        { id: "etiquetar", rotulo: "Etiquetar", acao: { type: "add_tag", config: { tags: ["esperando"] } } },
      ],
    },
  };
  const LEAD_IN_PIPELINE = { id: LEAD, contact_id: null, pipeline_id: PIPELINE, stage_id: "outra", tags: [] as string[] };
  const eventOfLead = (eventType: string, metadata: Record<string, unknown> = {}): EventRow => ({
    ...event(),
    event_type: eventType,
    metadata,
  });

  it("deal moved → AI moves it: the marked event returns and the engine does NOT rerun the rule", async () => {
    decide.mockResolvedValue({ ok: true, escolha: "mover" });
    const rules = [{ id: RULE, name: "Regra de teste", conditions: [], actions: [AI_DECIDE_MOVE] }];

    const first = adminFake({ rules: rules, lead: LEAD_IN_PIPELINE });
    await runAutomationForEvent(first.admin, eventOfLead("lead.stage_changed"));

    expect(move, "a ação-alvo escolhida tem que ter movido o negócio").toHaveBeenCalledTimes(1);
    const requestId = (move.mock.calls[0]![1] as HandlerCtx).requestId;
    expect(requestId).toBe(`rule:${RULE}`);



    const second = adminFake({ rules: rules, lead: LEAD_IN_PIPELINE });
    const returnValue = await runAutomationForEvent(second.admin, eventOfLead("lead.stage_changed", { request_id: requestId }));

    expect(returnValue).toMatchObject({ status: "skipped", detail: "caused_by_rule" });
    expect(decide, "a volta não pode perguntar à IA de novo").toHaveBeenCalledTimes(1);
    expect(move, "a volta não pode mover de novo").toHaveBeenCalledTimes(1);
  });

  it.each(["lead.won", "lead.lost", "lead.reopened", "lead.assigned"])(
    "trigger %s (database trigger, unmarked): moving within an option is rejected at the boundary and engine",
    async (trigger) => {
      expect(createAutomationRuleSchema.safeParse(rule([AI_DECIDE_MOVE], trigger)).success, "a porta").toBe(false);

      const fake = adminFake({ rules: [{ id: RULE, name: "Regra de teste", conditions: [], actions: [AI_DECIDE_MOVE] }], lead: LEAD_IN_PIPELINE });
      await runAutomationForEvent(fake.admin, eventOfLead(trigger));

      const run = fake.inserts.find((i) => i.table === "automation_rule_runs");
      expect((run!.data.actions_result as Array<Record<string, unknown>>)[0]).toMatchObject({
        type: "ai_decide",
        status: "skipped",
        error: "acao_fecharia_laco",
      });
      expect(decide, "nem pergunta à IA").not.toHaveBeenCalled();
      expect(move).not.toHaveBeenCalled();
    },
  );
});

describe("engine precheck (postponeUntil)", () => {
  it("postponing the target action postpones the entire decision without calling the model", async () => {


    const { registerAction } = await import("@/lib/automation/actions");
    const postpone = vi.fn(async () => "2026-10-04T09:00:00.000Z");
    registerAction({
      type: "create_task",
      postponeUntil: postpone,
      execute: async () => ({ type: "create_task", status: "success" }),
    });

    const until = await executor().postponeUntil!(ctx({ lead: HYDRATED_LEAD }), AI_DECIDE.config);

    expect(until).toBe("2026-10-04T09:00:00.000Z");
    expect(postpone).toHaveBeenCalledWith(expect.anything(), AI_DECIDE.config.opcoes[1]!.acao.config);
    expect(decide, "adiado não pode gastar token").not.toHaveBeenCalled();
  });
});
