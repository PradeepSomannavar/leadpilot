
import { configWhenSavingFromScreen } from "@/lib/automation/config-ao-salvar";
import { screenIntervalHours, configIntervalHours } from "@/lib/automation/limite-por-contato";
import {
  GATILHO_DE_DATA_DO_FUNIL,
  dateTriggerConfig,
} from "@/lib/automation/gatilho-de-data-do-funil";
import {
  GATILHO_ETAPA_PARADA,
  GATILHO_SILENCIO,
  staleStageConfig,
  silenceConfig,
  type SilenceDirection,
} from "@/lib/automation/gatilhos-de-tempo";
import {
  MENSAGEM_DO_LACO_DE_LEAD,
  MENSAGEM_DO_RODIZIO_FORA_DO_LUGAR,
  acoesQueFechamLaco,
  createAutomationRuleSchema,
  type CreateAutomationRuleInput,
} from "@/lib/schemas/webhooks";
import {
  countConditions,
  isFieldCondition,
  MAX_CONDITIONS,
  VALUELESS_OPERATORS,
  type Conditions,
  type ConditionNode,
  type ConditionOp,
} from "@/lib/automation/conditions";


export type ConditionOperator = ConditionOp;


export type ConditionRow = {
  field: string;
  op: ConditionOperator;
  value: string;
  avancado?: boolean;
};


export function conditionRows(conditions: Conditions): ConditionRow[] {
  const flatten = (nodes: readonly ConditionNode[]): ConditionRow[] =>
    nodes.flatMap((inValue) =>
      isFieldCondition(inValue)
        ? [{ field: inValue.field, op: inValue.op, value: inValue.value }]
        : flatten(inValue.all ?? inValue.any ?? []),
    );
  return flatten(Array.isArray(conditions) ? conditions : (conditions.all ?? conditions.any ?? []));
}


export function doesDiagramEditConditions(conditions: Conditions): boolean {
  return Array.isArray(conditions) && conditions.every(isFieldCondition);
}


export type TriggerScreen = {

  fonte: string | null;

  umaVezPorContato: boolean;

  repetirAposHoras: string;
  data: { pipeline_id: string; campo: string; dias: string };
  tempo: { dias: string; direcao: SilenceDirection; proteger_pela_agenda: boolean };
};

export type RuleAction = { type: string; config: Record<string, unknown> };


type WithProblems = { problemas?: DiagramIssue[] };
export type TriggerData = { kind: "gatilho"; evento: string; tela: TriggerScreen } & WithProblems;
export type ConditionData = {
  kind: "condicoes";
  linhas: ConditionRow[];

  grupoPreservado?: Conditions;
} & WithProblems;
export type ActionData = { kind: "acao"; acao: RuleAction } & WithProblems;
export type BoxData = TriggerData | ConditionData | ActionData;
export type BoxKind = BoxData["kind"];


export type DiagramBox = {
  id: string;
  type: BoxKind;
  position: { x: number; y: number };
  data: BoxData;
};
export type DiagramConnection = { id: string; source: string; target: string };
export type Diagram = { caixas: DiagramBox[]; ligacoes: DiagramConnection[] };


export type SavedRule = {
  trigger_event: string;
  trigger_config: Record<string, unknown> | null;
  conditions: Conditions;
  actions: RuleAction[];
};

export type RuleBody = {
  name: string;
  trigger_event: string;

  conditions: Conditions;
  actions: RuleAction[];
  trigger_config: Record<string, unknown>;
};


export type DiagramIssue = { caixa: string | null; mensagem: string };

export const ID_DO_GATILHO = "gatilho";
export const ID_DAS_CONDICOES = "condicoes";
export const MAX_ACTIONS = 10;

export { MAX_CONDITIONS };
const DEFAULT_DAYS = "7";


export const ISSUES = {
  semNome: "Give the automation a name.",
  semGatilho: "The automation needs a trigger.",
  semEvento: "Choose what triggers the automation.",
  duasEntradas:
    "This box receives two connections. In an automation each box comes from a single place: the actions form a chain.",
  condicoesForaDoLugar:
    "Conditions are checked before any action. Connect this box right after the trigger.",
  circulo: "This connection closes a loop: the actions run once, in order.",
  foraDaAutomacao:
    "This box isn't connected to the automation. Connect it or delete it: as it is, it wouldn't be saved.",
  semAcao: "Connect at least one action after the trigger.",
  acoesDemais: "An automation has at most 10 actions.",
  condicoesDemais: "At most 10 conditions.",
  condicaoGrandeDemais: "Review the conditions: a field or value exceeded the allowed length.",
  gatilhoInvalido: "Review the trigger settings.",
  acaoDesconhecida: "This action doesn't exist in this installation. Delete the box or choose another action.",
  campoGrandeDemais: "A field in this action exceeded the allowed length.",
  acaoIncompleta: "Review this action's fields.",
  passoDaIaInvalido: "This “the AI decides” step is incomplete. Today it can only be fixed through the API.",
} as const;


export const FIELD_ISSUE: Record<string, string> = {
  pipeline_id: "Choose the pipeline.",
  stage_id: "Choose the stage.",
  channel_session_id: "Choose the WhatsApp number.",
  template: "Write the message.",
  agent_id: "Choose the agent that writes.",
  instruction: "Say what the AI should do with the data.",
  tags: "Write 1 to 10 tags, each up to 60 characters.",
  user_id: "Choose the agent.",
  fila: "Build the rotation queue with at least one person, without repeating anyone.",
  modo: MENSAGEM_DO_RODIZIO_FORA_DO_LUGAR,
  url: "Enter a valid address, starting with https://.",
  flow_pointer_id: "Choose the follow-up flow.",
  titulo: "Give the task a title.",
  vence_em_dias: "The deadline goes from 0 to 365 days.",
  atribuir_a: "Choose who receives the task.",
  prioridade: "Choose the priority.",
  plano_id: "Choose the task plan.",
};




export function triggerScreen(config: unknown): TriggerScreen {
  const data = dateTriggerConfig(config);
  const silence = silenceConfig(config);
  const time = silence ?? staleStageConfig(config);
  const source =
    config && typeof config === "object" && !Array.isArray(config)
      ? (config as Record<string, unknown>).webhook_source_id
      : undefined;
  const limit =
    config && typeof config === "object" && !Array.isArray(config)
      ? (config as Record<string, unknown>).uma_vez_por_contato
      : undefined;


  const interval = configIntervalHours(config);
  return {
    fonte: typeof source === "string" ? source : null,
    umaVezPorContato: limit === true,
    repetirAposHoras: interval === null ? "" : String(interval),
    data: data
      ? { pipeline_id: data.pipeline_id, campo: data.campo, dias: String(data.dias) }
      : { pipeline_id: "", campo: "", dias: DEFAULT_DAYS },
    tempo: {
      dias: time ? String(time.dias) : DEFAULT_DAYS,
      direcao: silence ? silence.direcao : "da_equipe",
      proteger_pela_agenda: time ? time.proteger_pela_agenda : false,
    },
  };
}


export function triggerConfigFromScreen(
  event: string,
  screen: TriggerScreen,
  storedRule: Pick<SavedRule, "trigger_event" | "trigger_config"> | null,
): Record<string, unknown> {
  const base = {
    gatilhoDaRegra: storedRule?.trigger_event,
    configDaRegra: storedRule?.trigger_config,
    gatilhoDaTela: event,
  };
  const days = (text: string) => (text.trim() === "" ? Number.NaN : Number(text));
  if (event === GATILHO_DE_DATA_DO_FUNIL) {
    return configWhenSavingFromScreen({
      ...base,
      configDaTela: { pipeline_id: screen.data.pipeline_id, campo: screen.data.campo, dias: days(screen.data.dias) },
    });
  }
  if (event === GATILHO_SILENCIO || event === GATILHO_ETAPA_PARADA) {
    return configWhenSavingFromScreen({
      ...base,
      configDaTela: {
        dias: days(screen.tempo.dias),
        ...(event === GATILHO_SILENCIO ? { direcao: screen.tempo.direcao } : {}),
        proteger_pela_agenda: screen.tempo.proteger_pela_agenda,
      },
    });
  }
  if (event === "lead.created") {

    const hours = screenIntervalHours(screen.repetirAposHoras, screen.umaVezPorContato);
    const config = configWhenSavingFromScreen({
      ...base,
      configDaTela: {
        webhook_source_id: screen.fonte,


        uma_vez_por_contato: screen.umaVezPorContato,
        ...(hours !== null ? { repetir_apos_horas: hours } : {}),
      },
    });
    if (hours === null) delete config.repetir_apos_horas;
    return config;
  }


  return configWhenSavingFromScreen({ ...base, configDaTela: {} });
}




export function ruleDiagram(rule: SavedRule | null): Diagram {
  const boxes: DiagramBox[] = [
    {
      id: ID_DO_GATILHO,
      type: "gatilho",
      position: { x: 0, y: 0 },
      data: { kind: "gatilho", evento: rule?.trigger_event ?? "", tela: triggerScreen(rule?.trigger_config ?? null) },
    },
  ];
  const calls: DiagramConnection[] = [];
  let previous = ID_DO_GATILHO;
  const enable = (destination: string) => {
    calls.push({ id: `ligacao-${calls.length + 1}`, source: previous, target: destination });
    previous = destination;
  };
  if (rule) {
    const editable = doesDiagramEditConditions(rule.conditions);


    if (!editable || countConditions(rule.conditions) > 0) {
      boxes.push({
        id: ID_DAS_CONDICOES,
        type: "condicoes",
        position: { x: 0, y: 0 },
        data: {
          kind: "condicoes",
          linhas: conditionRows(rule.conditions),
          ...(editable ? {} : { grupoPreservado: rule.conditions }),
        },
      });
      enable(ID_DAS_CONDICOES);
    }
  }
  (rule?.actions ?? []).forEach((action, i) => {
    const id = `acao-${i + 1}`;
    boxes.push({ id, type: "acao", position: { x: 0, y: 0 }, data: { kind: "acao", acao: action } });
    enable(id);
  });
  return { caixas: boxes, ligacoes: calls };
}




export type ScreenExtras = { etapa?: string; eventoDaRegra?: string };
export type ScreenBox = {
  id: string;
  type?: BoxKind;
  position: { x: number; y: number };
  data: BoxData & ScreenExtras;
};


export function screenDiagram(
  nodes: readonly ScreenBox[],
  calls: readonly DiagramConnection[],
): Diagram {
  return {
    caixas: nodes.map((n) => {
      const { etapa: _stage, eventoDaRegra: _eventOfRule, problemas: _problems, ...data } = n.data;
      return { id: n.id, type: n.type ?? n.data.kind, position: n.position, data: data as BoxData };
    }),
    ligacoes: calls.map((l) => ({ id: l.id, source: l.source, target: l.target })),
  };
}



export type Traversal = {
  gatilho: DiagramBox | null;
  condicoes: DiagramBox | null;

  acoes: DiagramBox[];

  fila: DiagramBox[];

  problemas: DiagramIssue[];
};

const outputOf = (d: Diagram, id: string) => d.ligacoes.find((l) => l.source === id);
const boxOf = (d: Diagram, id: string) => d.caixas.find((c) => c.id === id);


export function traverse(design: Diagram): Traversal {
  const problems: DiagramIssue[] = [];
  const trigger = design.caixas.find((c) => c.data.kind === "gatilho") ?? null;
  if (!trigger) {
    return { gatilho: null, condicoes: null, acoes: [], fila: [], problemas: [{ caixa: null, mensagem: ISSUES.semGatilho }] };
  }
  for (const c of design.caixas) {
    if (design.ligacoes.filter((l) => l.target === c.id).length > 1) {
      problems.push({ caixa: c.id, mensagem: ISSUES.duasEntradas });
    }
  }
  const seen = new Set([trigger.id]);
  const queue: DiagramBox[] = [trigger];
  const actions: DiagramBox[] = [];
  let conditionsLocal: DiagramBox | null = null;
  let call = outputOf(design, trigger.id);
  let next = call ? boxOf(design, call.target) : undefined;
  if (next?.data.kind === "condicoes") {
    conditionsLocal = next;
    seen.add(next.id);
    queue.push(next);
    call = outputOf(design, next.id);
    next = call ? boxOf(design, call.target) : undefined;
  }
  while (next) {
    if (seen.has(next.id)) {
      problems.push({ caixa: next.id, mensagem: ISSUES.circulo });
      break;
    }
    seen.add(next.id);
    queue.push(next);
    if (next.data.kind === "condicoes") problems.push({ caixa: next.id, mensagem: ISSUES.condicoesForaDoLugar });
    else if (next.data.kind === "acao") actions.push(next);
    else break;
    call = outputOf(design, next.id);
    next = call ? boxOf(design, call.target) : undefined;
  }
  for (const c of design.caixas) {
    if (!seen.has(c.id)) problems.push({ caixa: c.id, mensagem: ISSUES.foraDaAutomacao });
  }
  if (actions.length === 0) problems.push({ caixa: (conditionsLocal ?? trigger).id, mensagem: ISSUES.semAcao });
  if (actions.length > MAX_ACTIONS) problems.push({ caixa: actions[MAX_ACTIONS]!.id, mensagem: ISSUES.acoesDemais });
  return { gatilho: trigger, condicoes: conditionsLocal, acoes: actions, fila: queue, problemas: problems };
}




export function diagramBody(
  entry: { nome: string; desenho: Diagram; regraGravada: SavedRule | null },
  path: Traversal = traverse(entry.desenho),
): RuleBody {
  const trigger = path.gatilho?.data.kind === "gatilho" ? path.gatilho.data : null;
  const event = trigger?.evento ?? "";
  const dataLocal = path.condicoes?.data.kind === "condicoes" ? path.condicoes.data : null;
  const conditions: Conditions =
    dataLocal?.grupoPreservado ??
    (dataLocal?.linhas ?? [])
      .filter((c) => c.field.trim() && (VALUELESS_OPERATORS.has(c.op) || c.value.trim()))
      .map((c) => ({
        field: c.field.trim(),
        op: c.op,
        value: VALUELESS_OPERATORS.has(c.op) ? "" : c.value.trim(),
      }));
  return {
    name: entry.nome,
    trigger_event: event,
    conditions,
    actions: path.acoes.map((c) => (c.data as ActionData).acao),
    trigger_config: trigger ? triggerConfigFromScreen(event, trigger.tela, entry.regraGravada) : {},
  };
}

type Refusal = { path: ReadonlyArray<PropertyKey>; code: string; message: string };

function problemOfRefusal(refusal: Refusal, path: Traversal): DiagramIssue | null {
  const [root, index, ...rest] = refusal.path;
  const trigger = path.gatilho?.id ?? null;
  if (root === "name") return { caixa: null, mensagem: ISSUES.semNome };
  if (root === "trigger_event") return { caixa: trigger, mensagem: ISSUES.semEvento };
  if (root === "trigger_config") {

    return { caixa: trigger, mensagem: refusal.code === "custom" ? refusal.message : ISSUES.gatilhoInvalido };
  }
  if (root === "conditions") {


    if (refusal.code === "custom") {
      return { caixa: path.condicoes?.id ?? trigger, mensagem: refusal.message };
    }
    return {
      caixa: path.condicoes?.id ?? trigger,
      mensagem: index === undefined ? ISSUES.condicoesDemais : ISSUES.condicaoGrandeDemais,
    };
  }
  if (root === "actions") {

    if (typeof index !== "number") return null;
    const box = path.acoes[index];
    if (!box) return null;
    const action = (box.data as ActionData).acao;
    if (action.type === "ai_decide") {


      const ofRotation = refusal.message === MENSAGEM_DO_RODIZIO_FORA_DO_LUGAR;
      return { caixa: box.id, mensagem: ofRotation ? MENSAGEM_DO_RODIZIO_FORA_DO_LUGAR : ISSUES.passoDaIaInvalido };
    }
    const field = rest.find((p): p is string => typeof p === "string" && p !== "config");
    if (field === undefined || field === "type") return { caixa: box.id, mensagem: ISSUES.acaoDesconhecida };
    if (refusal.code === "too_big" && field !== "tags" && field !== "vence_em_dias") {
      return { caixa: box.id, mensagem: ISSUES.campoGrandeDemais };
    }
    return { caixa: box.id, mensagem: FIELD_ISSUE[field] ?? ISSUES.acaoIncompleta };
  }
  return null;
}


export function validateDiagram(entry: {
  nome: string;
  desenho: Diagram;
  regraGravada: SavedRule | null;
}):
  | { ok: true; corpo: CreateAutomationRuleInput; problemas: [] }
  | { ok: false; corpo: RuleBody; problemas: DiagramIssue[] } {
  const path = traverse(entry.desenho);
  const body = diagramBody(entry, path);
  const problems = [...path.problemas];
  const event = body.trigger_event;
  const loop = new Set(acoesQueFechamLaco(event, body.actions));
  if (loop.size > 0) {
    for (const box of path.acoes) {
      if (acoesQueFechamLaco(event, [(box.data as ActionData).acao]).length > 0) {
        problems.push({ caixa: box.id, mensagem: MENSAGEM_DO_LACO_DE_LEAD });
      }
    }
  }
  const result = createAutomationRuleSchema.safeParse(body);
  if (!result.success) {
    for (const refusal of result.error.issues) {
      const problem = problemOfRefusal(refusal, path);
      if (problem) problems.push(problem);
    }
  }
  const unique = problems.filter(
    (p, i) => problems.findIndex((q) => q.caixa === p.caixa && q.mensagem === p.mensagem) === i,
  );
  if (unique.length === 0 && result.success) return { ok: true, corpo: result.data, problemas: [] };


  if (unique.length === 0) unique.push({ caixa: null, mensagem: ISSUES.acaoIncompleta });
  return { ok: false, corpo: body, problemas: unique };
}




export function nextId(ids: string[], prefix: string): string {
  const largest = ids.reduce((m, id) => {
    const n = new RegExp(`^${prefix}-(\\d+)$`).exec(id)?.[1];
    return n ? Math.max(m, Number(n)) : m;
  }, 0);
  return `${prefix}-${largest + 1}`;
}


export function insertAfter(design: Diagram, anchorId: string | null, newValue: DiagramBox): Diagram {
  const path = traverse(design);
  let anchor: DiagramBox | null;
  if (newValue.data.kind === "condicoes") anchor = path.gatilho;
  else {
    const chosen = anchorId ? path.fila.find((c) => c.id === anchorId) ?? null : null;
    anchor = chosen ?? path.acoes[path.acoes.length - 1] ?? path.condicoes ?? path.gatilho;
    if (anchor && anchor.data.kind === "gatilho" && path.condicoes) anchor = path.condicoes;
  }
  const boxes = [...design.caixas, newValue];
  if (!anchor) return { caixas: boxes, ligacoes: design.ligacoes };
  const old = outputOf(design, anchor.id);
  const ids = design.ligacoes.map((l) => l.id);
  const first = nextId(ids, "ligacao");
  const calls = design.ligacoes.filter((l) => l !== old);
  calls.push({ id: first, source: anchor.id, target: newValue.id });
  if (old) calls.push({ id: nextId([...ids, first], "ligacao"), source: newValue.id, target: old.target });
  return { caixas: boxes, ligacoes: calls };
}


export function deleteBox(design: Diagram, id: string): Diagram {
  const box = boxOf(design, id);
  if (!box || box.data.kind === "gatilho") return design;
  const entry = design.ligacoes.find((l) => l.target === id);
  const output = outputOf(design, id);
  const calls = design.ligacoes.filter((l) => l.source !== id && l.target !== id);
  if (entry && output && entry.source !== output.target) {
    calls.push({ id: nextId(design.ligacoes.map((l) => l.id), "ligacao"), source: entry.source, target: output.target });
  }
  return { caixas: design.caixas.filter((c) => c.id !== id), ligacoes: calls };
}


export function deleteConnection(design: Diagram, id: string): Diagram {
  return { caixas: design.caixas, ligacoes: design.ligacoes.filter((l) => l.id !== id) };
}

export const CONNECTION_REJECTIONS = {
  noGatilho: "The trigger doesn't receive connections: it's the start of the automation.",
  condicoesDepoisDoGatilho: "Conditions come right after the trigger: they're checked before any action.",
  circulo: "That connection would close a loop: the actions run once, in order.",
} as const;
export const REPLACED_CONNECTION_NOTICE =
  "Each box comes from a single place: this box's previous connection was replaced by the new one.";

function reach(design: Diagram, from: string, until: string): boolean {
  const seen = new Set<string>();
  const queue = [from];
  while (queue.length) {
    const current = queue.shift()!;
    if (current === until) return true;
    if (seen.has(current)) continue;
    seen.add(current);
    for (const l of design.ligacoes) if (l.source === current) queue.push(l.target);
  }
  return false;
}


export function connect(
  design: Diagram,
  origin: string,
  destination: string,
): { ok: true; desenho: Diagram; aviso: string | null } | { ok: false; recusa: string | null } {
  if (origin === destination) return { ok: false, recusa: null };
  const from = boxOf(design, origin);
  const to = boxOf(design, destination);
  if (!from || !to) return { ok: false, recusa: null };
  if (to.data.kind === "gatilho") return { ok: false, recusa: CONNECTION_REJECTIONS.noGatilho };
  if (to.data.kind === "condicoes" && from.data.kind !== "gatilho") {
    return { ok: false, recusa: CONNECTION_REJECTIONS.condicoesDepoisDoGatilho };
  }
  if (reach(design, destination, origin)) return { ok: false, recusa: CONNECTION_REJECTIONS.circulo };
  const changedEntry = design.ligacoes.some((l) => l.target === destination && l.source !== origin);
  const calls = design.ligacoes.filter((l) => l.source !== origin && l.target !== destination);
  calls.push({ id: nextId(design.ligacoes.map((l) => l.id), "ligacao"), source: origin, target: destination });
  return { ok: true, desenho: { caixas: design.caixas, ligacoes: calls }, aviso: changedEntry ? REPLACED_CONNECTION_NOTICE : null };
}



export const BOX_WIDTH = 224;
const ESTIMATED_HEIGHT = 88;
const SPACE_VERTICAL = 56;
const UNBOUND_COLUMN = -(BOX_WIDTH + 120);


export function arrange(design: Diagram, heights?: ReadonlyMap<string, number>): Diagram {
  const path = traverse(design);
  const height = (id: string) => heights?.get(id) ?? ESTIMATED_HEIGHT;
  const positions = new Map<string, { x: number; y: number }>();
  let y = 0;
  for (const c of path.fila) {
    positions.set(c.id, { x: 0, y });
    y += height(c.id) + SPACE_VERTICAL;
  }
  let yReleased = 0;
  for (const c of design.caixas) {
    if (positions.has(c.id)) continue;
    positions.set(c.id, { x: UNBOUND_COLUMN, y: yReleased });
    yReleased += height(c.id) + SPACE_VERTICAL;
  }
  return {
    caixas: design.caixas.map((c) => ({ ...c, position: positions.get(c.id) ?? c.position })),
    ligacoes: design.ligacoes,
  };
}
