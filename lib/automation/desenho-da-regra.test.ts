import { describe, expect, it } from "vitest";

import {
  MENSAGEM_DO_LACO_DE_LEAD,
  MENSAGEM_DO_RODIZIO_FORA_DO_LUGAR,
  createAutomationRuleSchema,
} from "@/lib/schemas/webhooks";
import { evaluateConditions } from "@/lib/automation/conditions";

import {
  REPLACED_CONNECTION_NOTICE,
  ID_DAS_CONDICOES,
  ID_DO_GATILHO,
  ISSUES,
  FIELD_ISSUE,
  CONNECTION_REJECTIONS,
  diagramBody,
  ruleDiagram,
  screenDiagram,
  deleteBox,
  insertAfter,
  connect,
  arrange,
  traverse,
  validateDiagram,
  type DiagramBox,
  type ActionData,
  type Diagram,
  type SavedRule,
} from "./desenho-da-regra";

const U = (n: number) => `${String(n).repeat(8).slice(0, 8)}-1111-4111-8111-111111111111`;
const CHANNEL = U(1);
const PIPELINE = U(2);
const STAGE = U(3);
const PERSON = U(4);
const AGENT = U(5);
const FLOW = U(6);
const SOURCE = U(7);

const FIXED_ACTIONS: SavedRule["actions"] = [
  { type: "create_or_move_lead", config: { pipeline_id: PIPELINE, stage_id: STAGE } },
  { type: "send_whatsapp_message", config: { channel_session_id: CHANNEL, template: "Oi {{nome}}" } },
  { type: "add_tag", config: { tags: ["vip", "site"] } },
  { type: "send_ai_message", config: { agent_id: AGENT, channel_session_id: CHANNEL, instruction: "Agradeça." } },
  { type: "call_webhook", config: { url: "https://erp.exemplo.com.br/hook", secret_enc: "abc123", include_owner: true } },
  { type: "start_message_flow", config: { flow_pointer_id: FLOW } },
  {
    type: "create_task",
    config: { titulo: "Ligar para {{contact.name}}", vence_em_dias: 2, atribuir_a: { usuario_id: PERSON }, prioridade: "high" },
  },
  { type: "apply_task_plan", config: { plano_id: "onboarding-comprador" } },
  { type: "assign_owner", config: { user_id: PERSON } },
];

const AI_STEP = {
  type: "ai_decide",
  config: {
    custo_de_token: true,
    instrucao: "Decida se o cliente quer visita ou só tem dúvida.",
    opcoes: [
      { id: "visita", rotulo: "Quer visita", acao: { type: "create_or_move_lead", config: { pipeline_id: PIPELINE, stage_id: STAGE } } },
      { id: "duvida", rotulo: "Só dúvida", acao: { type: "add_tag", config: { tags: ["duvida"] } } },
    ],
  },
};


const RULES: Array<[string, SavedRule]> = [
  ["todas as ações fixas, sem condição", { trigger_event: "lead.stage_changed", trigger_config: {}, conditions: [], actions: FIXED_ACTIONS }],
  [
    "contato novo de uma fonte, com condições de lista e de texto",
    {
      trigger_event: "lead.created",
      trigger_config: { webhook_source_id: SOURCE, uma_vez_por_contato: false },
      conditions: [
        { field: "lead.tags", op: "contains", value: "vip" },
        { field: "lead.source_metadata.utm_source", op: "eq", value: "google" },
        { field: "lead.custom_fields.bairro", op: "neq", value: "Centro" },
      ],
      actions: [FIXED_ACTIONS[1]!],
    },
  ],
  [
    "data do funil com N negativo",
    { trigger_event: "lead.date_field_due", trigger_config: { pipeline_id: PIPELINE, campo: "data_assinatura", dias: -60 }, conditions: [], actions: [FIXED_ACTIONS[6]!] },
  ],
  [
    "silêncio do cliente protegido pela agenda",
    { trigger_event: "lead.silent_for", trigger_config: { dias: 3, direcao: "do_cliente", proteger_pela_agenda: true }, conditions: [], actions: [FIXED_ACTIONS[6]!] },
  ],
  [
    "etapa parada com etapa de destino",
    {
      trigger_event: "lead.stage_stale",
      trigger_config: { dias: 7, proteger_pela_agenda: false },
      conditions: [{ field: "event.to_stage_id", op: "eq", value: STAGE }],
      actions: [FIXED_ACTIONS[6]!],
    },
  ],
  [
    "passo a IA decide no meio da fila (gravado pela API)",
    { trigger_event: "message.received", trigger_config: {}, conditions: [{ field: "contact.tags", op: "contains", value: "cliente" }], actions: [AI_STEP, FIXED_ACTIONS[2]!] },
  ],
  [
    "contato novo com o limite de uma vez por contato (#2974)",
    {
      trigger_event: "lead.created",
      trigger_config: { webhook_source_id: SOURCE, uma_vez_por_contato: true },
      conditions: [],
      actions: [FIXED_ACTIONS[1]!],
    },
  ],
];


function whatApiStores(name: string, rule: SavedRule) {
  return createAutomationRuleSchema.parse({ name: name, ...rule, trigger_config: rule.trigger_config ?? {} });
}

function boxOfAction(id: string, action: ActionData["acao"]): DiagramBox {
  return { id, type: "acao", position: { x: 0, y: 0 }, data: { kind: "acao", acao: action } };
}

describe("round trip: opening and saving unchanged in the designer preserves the rule", () => {
  it("positive control: reference rules satisfy the schema", () => {
    for (const [name, rule] of RULES) expect(() => whatApiStores(name, rule), name).not.toThrow();
  });

  it.each(RULES)("%s", (name, rule) => {
    const result = validateDiagram({ nome: name, desenho: ruleDiagram(rule), regraGravada: rule });
    expect(result.problemas).toEqual([]);
    expect(result.ok).toBe(true);
    expect(result.corpo).toEqual(whatApiStores(name, rule));
  });

  it("the AI decision step returns byte for byte in the same queue position", () => {
    const rule = RULES[5]![1];
    const body = diagramBody({ nome: "x", desenho: ruleDiagram(rule), regraGravada: rule });
    expect(body.actions[0]).toBe(AI_STEP);
    expect(body.actions.map((a) => a.type)).toEqual(["ai_decide", "add_tag"]);
  });

  it("API-only trigger configuration survives saving (issue #2483)", () => {
    const rule: SavedRule = {
      trigger_event: "lead.stage_stale",
      trigger_config: { dias: 5, proteger_pela_agenda: false, pipeline_id: PIPELINE, stage_id: STAGE },
      conditions: [],
      actions: [FIXED_ACTIONS[2]!],
    };
    const body = diagramBody({ nome: "x", desenho: ruleDiagram(rule), regraGravada: rule });
    expect(body.trigger_config).toEqual({ dias: 5, proteger_pela_agenda: false, pipeline_id: PIPELINE, stage_id: STAGE });
  });

  it("changing the trigger does not carry over the old trigger's configuration", () => {
    const rule = RULES[3]![1];
    const design = ruleDiagram(rule);
    const trigger = design.caixas[0]!;
    if (trigger.data.kind !== "gatilho") throw new Error("a primeira caixa é o gatilho");
    trigger.data.evento = "lead.won";
    expect(diagramBody({ nome: "x", desenho: design, regraGravada: rule }).trigger_config).toEqual({});
  });

  it("incomplete conditions are discarded as in the existing editor", () => {
    const design = ruleDiagram(RULES[1]![1]);
    const conditions = design.caixas.find((c) => c.id === ID_DAS_CONDICOES)!;
    if (conditions.data.kind !== "condicoes") throw new Error("caixa de condições");
    conditions.data.linhas.push({ field: "lead.title", op: "eq", value: "  " }, { field: "", op: "eq", value: "x" });
    const body = diagramBody({ nome: "x", desenho: design, regraGravada: null });
    expect(body.conditions).toHaveLength(3);
  });

  it("new automation: only the trigger, without an event", () => {
    const design = ruleDiagram(null);
    expect(design.caixas.map((c) => c.id)).toEqual([ID_DO_GATILHO]);
    const r = validateDiagram({ nome: "New", desenho: design, regraGravada: null });
    expect(r.ok).toBe(false);
    expect(r.problemas).toContainEqual({ caixa: ID_DO_GATILHO, mensagem: ISSUES.semAcao });
    expect(r.problemas).toContainEqual({ caixa: ID_DO_GATILHO, mensagem: ISSUES.semEvento });
  });
});

describe("screen round trip: UI-only data does not erase the rule", () => {

  const inScreen = (d: Diagram, event: string) =>
    d.caixas.map((c) => ({
      ...c,
      data: { ...c.data, etapa: "When", eventoDaRegra: event, problemas: [{ caixa: c.id, mensagem: "da gravação anterior" }] },
    }));

  it.each(RULES)("%s", (name, rule) => {
    const design = ruleDiagram(rule);
    const returnValue = screenDiagram(inScreen(design, rule.trigger_event), design.ligacoes);
    expect(returnValue).toEqual(design);
    expect(validateDiagram({ nome: name, desenho: returnValue, regraGravada: rule }).corpo).toEqual(whatApiStores(name, rule));
  });

  it("the win trigger remains a win trigger after editing, preserving the palette's loop guard", () => {
    const rule: SavedRule = {
      trigger_event: "lead.won",
      trigger_config: {},
      conditions: [],
      actions: [{ type: "add_tag", config: { tags: ["ganho"] } }],
    };
    const design = ruleDiagram(rule);
    const trigger = traverse(screenDiagram(inScreen(design, "lead.won"), design.ligacoes)).gatilho;
    expect(trigger?.data).toMatchObject({ kind: "gatilho", evento: "lead.won" });
  });
});

describe("queue: inserting, deleting and linking preserve a queue", () => {
  const base = () => ruleDiagram(RULES[1]![1]);
  const order = (d: Diagram) => traverse(d).fila.map((c) => c.id);

  it("palette clicks append the action when nothing is selected", () => {
    const d = insertAfter(base(), null, boxOfAction("acao-2", FIXED_ACTIONS[2]!));
    expect(order(d)).toEqual([ID_DO_GATILHO, ID_DAS_CONDICOES, "acao-1", "acao-2"]);
  });

  it("with a selection, inserts after the selected box and reconnects the remainder", () => {
    let d = insertAfter(base(), null, boxOfAction("acao-2", FIXED_ACTIONS[2]!));
    d = insertAfter(d, "acao-1", boxOfAction("acao-3", FIXED_ACTIONS[8]!));
    expect(order(d)).toEqual([ID_DO_GATILHO, ID_DAS_CONDICOES, "acao-1", "acao-3", "acao-2"]);
    expect(traverse(d).problemas).toEqual([]);
  });

  it("actions never go between the trigger and conditions", () => {
    const d = insertAfter(base(), ID_DO_GATILHO, boxOfAction("acao-2", FIXED_ACTIONS[2]!));
    expect(order(d)).toEqual([ID_DO_GATILHO, ID_DAS_CONDICOES, "acao-2", "acao-1"]);
  });

  it("conditions go immediately after the trigger", () => {
    const withoutCondition = ruleDiagram({ ...RULES[0]![1], actions: [FIXED_ACTIONS[2]!] });
    const d = insertAfter(withoutCondition, "acao-1", {
      id: ID_DAS_CONDICOES,
      type: "condicoes",
      position: { x: 0, y: 0 },
      data: { kind: "condicoes", linhas: [] },
    });
    expect(order(d)).toEqual([ID_DO_GATILHO, ID_DAS_CONDICOES, "acao-1"]);
  });

  it("deleting a middle box closes the queue; the trigger cannot be removed", () => {
    const d = deleteBox(base(), ID_DAS_CONDICOES);
    expect(order(d)).toEqual([ID_DO_GATILHO, "acao-1"]);
    expect(deleteBox(base(), ID_DO_GATILHO)).toEqual(base());
  });

  it("linking rejects changes that would break the queue", () => {
    const d = insertAfter(base(), null, boxOfAction("acao-2", FIXED_ACTIONS[2]!));
    expect(connect(d, "acao-1", ID_DO_GATILHO)).toEqual({ ok: false, recusa: CONNECTION_REJECTIONS.noGatilho });
    expect(connect(d, "acao-2", ID_DAS_CONDICOES)).toEqual({ ok: false, recusa: CONNECTION_REJECTIONS.condicoesDepoisDoGatilho });
    expect(connect(d, "acao-2", "acao-1")).toEqual({ ok: false, recusa: CONNECTION_REJECTIONS.circulo });
  });

  it("linking into an already-connected box replaces the link and warns", () => {
    let d = insertAfter(base(), null, boxOfAction("acao-2", FIXED_ACTIONS[2]!));
    d = { ...d, caixas: [...d.caixas, boxOfAction("acao-3", FIXED_ACTIONS[8]!)] };
    const r = connect(d, "acao-3", "acao-2");
    if (!r.ok) throw new Error("devia ligar");
    expect(r.aviso).toBe(REPLACED_CONNECTION_NOTICE);
    expect(r.desenho.ligacoes.filter((l) => l.target === "acao-2")).toHaveLength(1);

    expect(traverse(r.desenho).problemas).toContainEqual({ caixa: "acao-3", mensagem: ISSUES.foraDaAutomacao });
  });

  it("organizing places the queue in one ordered column and disconnected boxes on the left", () => {
    const d = arrange({ ...base(), caixas: [...base().caixas, boxOfAction("solta-1", FIXED_ACTIONS[2]!)] });
    const y = (id: string) => d.caixas.find((c) => c.id === id)!.position.y;
    const x = (id: string) => d.caixas.find((c) => c.id === id)!.position.x;
    expect(y(ID_DO_GATILHO)).toBeLessThan(y(ID_DAS_CONDICOES));
    expect(y(ID_DAS_CONDICOES)).toBeLessThan(y("acao-1"));
    expect(x("solta-1")).toBeLessThan(x("acao-1"));
  });
});

describe("each problem appears on the box that caused it", () => {
  const rule = RULES[0]![1];

  it("empty action fields produce field-specific messages on that action's box", () => {
    const design = ruleDiagram({ ...rule, actions: [{ type: "send_whatsapp_message", config: { channel_session_id: "", template: "" } }] });
    const r = validateDiagram({ nome: "x", desenho: design, regraGravada: null });
    expect(r.problemas).toContainEqual({ caixa: "acao-1", mensagem: FIELD_ISSUE.channel_session_id });
    expect(r.problemas).toContainEqual({ caixa: "acao-1", mensagem: FIELD_ISSUE.template });
  });

  it("closing-trigger loops mark the action that would close the loop", () => {
    const design = ruleDiagram({ ...rule, trigger_event: "lead.won", actions: [FIXED_ACTIONS[2]!, FIXED_ACTIONS[8]!] });
    const r = validateDiagram({ nome: "x", desenho: design, regraGravada: null });
    expect(r.problemas).toEqual([{ caixa: "acao-2", mensagem: MENSAGEM_DO_LACO_DE_LEAD }]);
  });

  it("loops hidden in an AI option mark the AI step", () => {
    const design = ruleDiagram({ ...rule, trigger_event: "lead.won", actions: [AI_STEP] });
    const r = validateDiagram({ nome: "x", desenho: design, regraGravada: null });
    expect(r.problemas).toEqual([{ caixa: "acao-1", mensagem: MENSAGEM_DO_LACO_DE_LEAD }]);
  });

  it("rotation hidden in an AI option explains the issue on the AI step (#2041)", () => {
    const rotation = { type: "assign_owner", config: { modo: "rodizio", fila: [{ user_id: PERSON, pausado: false }] } };
    const step = { ...AI_STEP, config: { ...AI_STEP.config, opcoes: [...AI_STEP.config.opcoes, { id: "r", rotulo: "Rotation", acao: rotation }] } };
    const design = ruleDiagram({ ...rule, actions: [step] });
    const r = validateDiagram({ nome: "x", desenho: design, regraGravada: null });
    expect(r.problemas).toEqual([{ caixa: "acao-1", mensagem: MENSAGEM_DO_RODIZIO_FORA_DO_LUGAR }]);
  });

  it("date trigger without a pipeline uses the schema's own message on the trigger", () => {
    const design = ruleDiagram({ ...rule, trigger_event: "lead.date_field_due", trigger_config: {} });
    const r = validateDiagram({ nome: "x", desenho: design, regraGravada: null });
    expect(r.problemas).toEqual([{ caixa: ID_DO_GATILHO, mensagem: "Choose the pipeline, the date field and how many days ahead to notify." }]);
  });

  it("missing name is an automation problem, not a box problem", () => {
    const r = validateDiagram({ nome: "", desenho: ruleDiagram(rule), regraGravada: null });
    expect(r.problemas).toEqual([{ caixa: null, mensagem: ISSUES.semNome }]);
  });

  it("eleven actions: the eleventh is marked", () => {
    const eleven = Array.from({ length: 11 }, () => FIXED_ACTIONS[2]!);
    const r = validateDiagram({ nome: "x", desenho: ruleDiagram({ ...rule, actions: eleven }), regraGravada: null });
    expect(r.problemas).toEqual([{ caixa: "acao-11", mensagem: ISSUES.acoesDemais }]);
  });

  it("a disconnected box prevents saving even when everything else is valid", () => {
    const d = ruleDiagram(rule);
    const r = validateDiagram({ nome: "x", desenho: { ...d, caixas: [...d.caixas, boxOfAction("acao-99", FIXED_ACTIONS[2]!)] }, regraGravada: null });
    expect(r.ok).toBe(false);
    expect(r.problemas).toEqual([{ caixa: "acao-99", mensagem: ISSUES.foraDaAutomacao }]);
  });

  it("conditions after an action are flagged as misplaced", () => {
    const d = ruleDiagram({ ...rule, actions: [FIXED_ACTIONS[2]!] });
    d.caixas.push({ id: ID_DAS_CONDICOES, type: "condicoes", position: { x: 0, y: 0 }, data: { kind: "condicoes", linhas: [] } });
    d.ligacoes.push({ id: "ligacao-9", source: "acao-1", target: ID_DAS_CONDICOES });
    expect(traverse(d).problemas).toContainEqual({ caixa: ID_DAS_CONDICOES, mensagem: ISSUES.condicoesForaDoLugar });
  });
});

describe("the designer does not destroy rules it cannot represent (#2727)", () => {
  const ANY_ONE: SavedRule = {
    trigger_event: "lead.created",
    trigger_config: {},
    conditions: {
      any: [
        { field: "lead.custom_fields.a", op: "eq", value: "1" },
        { field: "lead.custom_fields.b", op: "gte", value: "5" },
      ],
    },
    actions: [FIXED_ACTIONS[2]!],
  };

  it("`{any:[…]}` returns with the SAME combinator, never flattened into a list", () => {
    const design = ruleDiagram(ANY_ONE);
    const box = design.caixas.find((c) => c.id === ID_DAS_CONDICOES)!;
    if (box.data.kind !== "condicoes") throw new Error("a caixa de condições");


    expect(box.data.grupoPreservado).toEqual(ANY_ONE.conditions);

    const body = diagramBody({ nome: "Qualquer uma", desenho: design, regraGravada: ANY_ONE });
    expect(body.conditions).toEqual(ANY_ONE.conditions);

    const r = validateDiagram({ nome: "Qualquer uma", desenho: design, regraGravada: ANY_ONE });
    expect(r.problemas).toEqual([]);
    expect(r.ok).toBe(true);
    expect(r.corpo.conditions).toEqual(ANY_ONE.conditions);
  });

  it("a flattened list is NOT equivalent: `[a,b]` means \"all\"", () => {


    const context = { lead: { custom_fields: { a: "1", b: "2" } } };
    const group = ANY_ONE.conditions;
    const flattened = Array.isArray(group) ? group : group.any!;
    expect(evaluateConditions(group, context)).toBe(true);
    expect(evaluateConditions(flattened, context)).toBe(false);
  });

  it("`is_empty` returns as a condition without being swallowed by `value.trim()`", () => {
    const rule: SavedRule = {
      trigger_event: "message.received",
      trigger_config: {},
      conditions: [{ field: "contact.name", op: "is_empty", value: "" }],
      actions: [FIXED_ACTIONS[2]!],
    };
    const body = diagramBody({ nome: "No name", desenho: ruleDiagram(rule), regraGravada: rule });
    expect(body.conditions).toEqual([{ field: "contact.name", op: "is_empty", value: "" }]);
  });

  it("`is_not_empty` also returns with an empty stored value, as in the form", () => {
    const rule: SavedRule = {
      trigger_event: "message.received",
      trigger_config: {},
      conditions: [{ field: "contact.name", op: "is_not_empty", value: "lixo" }],
      actions: [FIXED_ACTIONS[2]!],
    };
    const design = ruleDiagram(rule);
    const box = design.caixas.find((c) => c.id === ID_DAS_CONDICOES)!;
    if (box.data.kind !== "condicoes") throw new Error("a caixa de condições");
    box.data.linhas[0] = { ...box.data.linhas[0]!, value: "  lixo  " };
    expect(diagramBody({ nome: "x", desenho: design, regraGravada: rule }).conditions).toEqual([
      { field: "contact.name", op: "is_not_empty", value: "" },
    ]);
  });

  it("CONTROL: `[x eq 1]` still returns its condition", () => {
    const rule: SavedRule = {
      trigger_event: "message.received",
      trigger_config: {},
      conditions: [{ field: "contact.name", op: "eq", value: "1" }],
      actions: [FIXED_ACTIONS[2]!],
    };
    expect(diagramBody({ nome: "x", desenho: ruleDiagram(rule), regraGravada: rule }).conditions).toEqual([
      { field: "contact.name", op: "eq", value: "1" },
    ]);
  });

  it("an EMPTY group (`{any:[]}`, always false) keeps its box and never becomes `[]`", () => {


    const rule: SavedRule = { ...ANY_ONE, conditions: { any: [] } };
    const design = ruleDiagram(rule);
    expect(design.caixas.some((c) => c.id === ID_DAS_CONDICOES)).toBe(true);
    const body = diagramBody({ nome: "x", desenho: design, regraGravada: rule });
    expect(body.conditions).toEqual({ any: [] });
    expect(validateDiagram({ nome: "x", desenho: design, regraGravada: rule }).problemas).toEqual([]);
  });

  it("designer group output matches API output and satisfies the schema", () => {
    const design = ruleDiagram(ANY_ONE);
    const r = validateDiagram({ nome: "Qualquer uma", desenho: design, regraGravada: ANY_ONE });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(createAutomationRuleSchema.parse(r.corpo).conditions).toEqual(ANY_ONE.conditions);
  });
});

describe("once-per-contact limit survives the designer (#2974)", () => {
  const ruleWithLimit = (trigger_event: string, enabled: boolean): SavedRule => ({
    trigger_event,
    trigger_config: { uma_vez_por_contato: enabled },
    conditions: [],
    actions: [FIXED_ACTIONS[2]!],
  });

  const triggerScreen = (design: Diagram) => {
    const box = design.caixas[0]!;
    if (box.data.kind !== "gatilho") throw new Error("a primeira caixa é o gatilho");
    return box.data.tela;
  };

  it("⭐ opening and saving unchanged preserves the enabled state", () => {
    const rule = ruleWithLimit("lead.created", true);
    const design = ruleDiagram(rule);
    expect(triggerScreen(design).umaVezPorContato, "o desenho não mostrou a opção ligada").toBe(true);

    expect(diagramBody({ nome: "x", desenho: design, regraGravada: rule }).trigger_config).toEqual({


      webhook_source_id: null,
      uma_vez_por_contato: true,
    });
    expect(validateDiagram({ nome: "x", desenho: design, regraGravada: rule }).ok).toBe(true);
  });

  it("⭐ disabling the checkbox writes `false`: merge does not retain stored `true`", () => {
    const rule = ruleWithLimit("lead.created", true);
    const design = ruleDiagram(rule);
    triggerScreen(design).umaVezPorContato = false;

    expect(diagramBody({ nome: "x", desenho: design, regraGravada: rule }).trigger_config).toEqual({
      webhook_source_id: null,
      uma_vez_por_contato: false,
    });
  });

  it("stored configuration survives saving for triggers the designer cannot configure", () => {
    const rule = ruleWithLimit("message.received", true);
    const body = diagramBody({ nome: "x", desenho: ruleDiagram(rule), regraGravada: rule });
    expect(body.trigger_config).toEqual({ uma_vez_por_contato: true });
  });

  it("CONTROL: a trigger without configuration still returns `{}`", () => {
    const rule: SavedRule = {
      trigger_event: "message.received",
      trigger_config: {},
      conditions: [],
      actions: [FIXED_ACTIONS[2]!],
    };
    expect(diagramBody({ nome: "x", desenho: ruleDiagram(rule), regraGravada: rule }).trigger_config).toEqual({});
  });
});

describe("minimum per-contact interval survives the designer (#2974, slice 2)", () => {
  const ruleWithInterval = (trigger_config: Record<string, unknown>): SavedRule => ({
    trigger_event: "lead.created",
    trigger_config,
    conditions: [],
    actions: [FIXED_ACTIONS[2]!],
  });

  const triggerScreen = (design: Diagram) => {
    const box = design.caixas[0]!;
    if (box.data.kind !== "gatilho") throw new Error("a primeira caixa é o gatilho");
    return box.data.tela;
  };

  const configOf = (rule: SavedRule, design = ruleDiagram(rule)) =>
    diagramBody({ nome: "x", desenho: design, regraGravada: rule }).trigger_config;

  it("⭐ opening and saving preserves N; an empty field does NOT invent the key", () => {
    const rule = ruleWithInterval({ uma_vez_por_contato: false, repetir_apos_horas: 24 });
    const design = ruleDiagram(rule);

    expect(triggerScreen(design).repetirAposHoras, "o desenho não mostrou o N gravado").toBe("24");
    expect(configOf(rule, design)).toEqual({
      webhook_source_id: null,
      uma_vez_por_contato: false,
      repetir_apos_horas: 24,
    });

    const withoutInterval = ruleWithInterval({ uma_vez_por_contato: false });
    const designWithout = ruleDiagram(withoutInterval);
    expect(triggerScreen(designWithout).repetirAposHoras).toBe("");
    const body = configOf(withoutInterval, designWithout);
    expect(body).toEqual({ webhook_source_id: null, uma_vez_por_contato: false });
    expect("repetir_apos_horas" in body, "a chave foi inventada num trigger_config que não a tinha").toBe(
      false,
    );
  });

  it("⭐ clearing the field DELETES stored N rather than retaining it during merge", () => {
    const rule = ruleWithInterval({ repetir_apos_horas: 48 });
    const design = ruleDiagram(rule);
    triggerScreen(design).repetirAposHoras = "";

    const body = configOf(rule, design);
    expect(body).toEqual({ webhook_source_id: null, uma_vez_por_contato: false });
    expect("repetir_apos_horas" in body).toBe(false);
  });

  it("⭐ with once-per-contact enabled, the designer does not store both limits", () => {
    const rule = ruleWithInterval({ uma_vez_por_contato: true, repetir_apos_horas: 24 });

    expect(configOf(rule)).toEqual({
      webhook_source_id: null,
      uma_vez_por_contato: true,
    });
  });

  it("out-of-range stored values open as empty and are not propagated", () => {
    const rule = ruleWithInterval({ repetir_apos_horas: "sim" });
    const design = ruleDiagram(rule);

    expect(triggerScreen(design).repetirAposHoras).toBe("");
    expect("repetir_apos_horas" in configOf(rule, design)).toBe(false);
  });

  it("the N stored by the screen passes API schema validation", () => {
    const rule = ruleWithInterval({ repetir_apos_horas: 720 });
    const result = validateDiagram({ nome: "x", desenho: ruleDiagram(rule), regraGravada: rule });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(createAutomationRuleSchema.parse(result.corpo).trigger_config).toMatchObject({
      repetir_apos_horas: 720,
    });
  });
});
