import type { FlowGraph, FlowEdge, FlowNode, NodeType } from './graph-schema';
import type { FollowupFlowSurface, TriggerConfig } from './api-schemas';
import { branchIdForCondition, nodeBranches } from './graph-schema';
import { rotuloDoRamo } from './rotulo-do-ramo';
import type { NomesDeValor } from './vocabulario';
import type { EtapaCitada } from './etapas-citadas';
import type { ModelosDaConta } from './modelos-citados';
import { recusaDeMotivoForaDoVocabulario } from '../leads/motivo-da-perda';
import { capabilitiesOf, transportaMensagem, type ChannelProvider } from '../channels/capabilities';
import { CUSTO_NO_MOTOR, TETO_DE_PASSOS_DO_MOTOR } from './custo-no-motor';
import { horarioDaEsperaValido } from './espera-no-horario';

/** Structural publish validator for follow-up flow graphs. */

export const PUBLISH_ERROR_CODES = [
  'no_trigger',
  'multiple_triggers',
  'unreachable_node',
  'no_end_path',
  'missing_class_edge',
  'missing_branch_edge',
  'missing_no_reply_edge',
  'missing_always_fallback',
  'empty_check_value',
  'check_value_not_number',
  'check_stage_not_found',
  'check_stage_archived',
  'grace_too_short',
  'long_wait_needs_template',
  'immune_wait_too_short',
  'cycle_without_wait',
  'max_steps_exceeded',


  'max_engine_steps_exceeded',
  'no_fora_da_superficie',
  'interno_com_envio',
  'roteiro_ramificado',
  'campo_repetido',
  'roteiro_em_ciclo',

  'etapa_destino_ausente',
  'etapa_destino_arquivada',
  'motivo_da_perda_ausente',
  'motivo_da_perda_invalido',
  'tag_ausente',


  'modelo_inexistente',


  'campo_de_data_ausente',


  'horario_da_espera_invalido',
] as const;
export type PublishErrorCode = (typeof PUBLISH_ERROR_CODES)[number];

export type PublishValidationError = {
  node_id: string | null;
  code: PublishErrorCode;
  message: string;

  branch_id?: string;
};

/**
 * AVISOS DE SEGURANÇA DA PUBLICAÇÃO — o que não reprova, mas quem publica
 * precisa ler antes de clicar.
 */
export const PUBLISH_WARNING_CODES = [

  'silencio_sem_teto',

  'silencio_sem_limite_de_repeticoes',

  'silencio_alcanca_nao_atendido',
] as const;
export type PublishWarningCode = (typeof PUBLISH_WARNING_CODES)[number];

export type PublishValidationWarning = {
  code: PublishWarningCode;
  message: string;
};


export type PublishValidationResult =
  | { ok: true; warnings?: PublishValidationWarning[] }
  | { ok: false; errors: PublishValidationError[]; warnings?: PublishValidationWarning[] };


export interface ContextoDoPublish {

  etapas?: ReadonlyMap<string, EtapaCitada>;

  surface?: FollowupFlowSurface;

  roteiro?: RoteiroDoPublish;

  exigeModeloForaDaJanela?: boolean;

  trigger?: TriggerConfig;

  modelos?: ModelosDaConta;
}


export const MENSAGEM_MODELO_INEXISTENTE =
  'Choose a message template: the one that was here doesn\'t exist in this account.';


export function avisosDoGatilho(trigger: TriggerConfig | undefined): PublishValidationWarning[] {
  if (!trigger || trigger.kind !== 'silence') return [];
  const notices: PublishValidationWarning[] = [];
  const p = trigger.params;

  if (!p.max_silence_minutes) {
    notices.push({
      code: 'silencio_sem_teto',
      message:
        'Without a “maximum silence”, the flow reaches EVERY contact silent for longer than the minimum — including those who disappeared months ago — and starts for all of them on the first sweep, one minute after publishing.',
    });
  }
  if (!p.max_enrollments_por_contato) {
    notices.push({
      code: 'silencio_sem_limite_de_repeticoes',
      message:
        'Without a repetition limit, the pause only SPACES OUT the restarts: someone who never replies keeps receiving the flow after each pause, indefinitely.',
    });
  }
  if (!p.exige_resposta_da_equipe) {
    notices.push({
      code: 'silencio_alcanca_nao_atendido',
      message:
        'Silence is counted from the CUSTOMER\'s last message, and a team message doesn\'t reset that count: someone who wrote and wasn\'t helped also enters the flow. Turn on “Only start if the team has already replied to the customer\'s last message” if the flow is for people who went quiet, not for people who are waiting.',
    });
  }
  return notices;
}


export function algumCanalExigeModeloForaDaJanela(providers: readonly (string | null)[]): boolean {
  return providers.some((p) => {
    if (!transportaMensagem(p)) return false;
    const caps = capabilitiesOf(p as ChannelProvider);
    return !caps.freeformOutsideWindow && caps.requiresTemplates;
  });
}

export interface RoteiroDoPublish {
  pointerId: string;
  encadeamentos: ReadonlyMap<string, { nome: string; proximos: readonly string[] }>;
}


export function proximosDoGrafo(graph: unknown): string[] {
  const nodes = (graph as { nodes?: unknown } | null)?.nodes;
  if (!Array.isArray(nodes)) return [];
  return nodes.flatMap((n) => {
    const endLocal = (n as { type?: unknown; config?: { ao_finalizar?: { tipo?: unknown; fluxo?: unknown } } }).config
      ?.ao_finalizar;
    return (n as { type?: unknown }).type === 'end' && endLocal?.tipo === 'proximo_fluxo' && typeof endLocal.fluxo === 'string'
      ? [endLocal.fluxo]
      : [];
  });
}


function cycleOfChaining(
  graph: FlowGraph,
  script: RoteiroDoPublish,
): string[] | null {
  const visitedLocal = new Set<string>();
  const search = (id: string, path: string[]): string[] | null => {
    if (id === script.pointerId) return path;
    if (visitedLocal.has(id)) return null;
    visitedLocal.add(id);
    const other = script.encadeamentos.get(id);
    if (!other) return null;
    for (const prox of other.proximos) {
      const found = search(prox, [...path, script.encadeamentos.get(prox)?.nome ?? 'this script']);
      if (found) return found;
    }
    return null;
  };
  for (const prox of proximosDoGrafo(graph)) {
    const foundLocal = search(prox, [script.encadeamentos.get(prox)?.nome ?? 'this script']);
    if (foundLocal) return foundLocal;
  }
  return null;
}


export const NOS_DA_SUPERFICIE: Record<FollowupFlowSurface, readonly NodeType[]> = {
  followup: ['trigger', 'wait', 'condition', 'ai_classify', 'match_reply', 'repeat', 'action', 'internal_task', 'move_lead', 'edit_lead_tag', 'end'],
  crm_automation: ['trigger', 'wait', 'condition', 'ai_classify', 'match_reply', 'repeat', 'action', 'internal_task', 'move_lead', 'edit_lead_tag', 'end'],
  atendimento: ['trigger', 'collect', 'skill', 'end'],
};


const NODES_THAT_SEND: readonly NodeType[] = ['action'];


function validateOnlyInternal(
  graph: FlowGraph,
  surface: FollowupFlowSurface,
  errors: PublishValidationError[],
): void {
  if (surface === 'atendimento') return;
  if (graph.settings?.somente_interno !== true) return;
  const senders = new Set(NODES_THAT_SEND);
  for (const n of [...graph.nodes].sort(byId)) {
    if (!senders.has(n.type)) continue;
    errors.push({
      node_id: n.id,
      code: 'interno_com_envio',
      message: `The flow is "internal only" and the box "${n.label}" sends a message to the customer — remove the "internal only" mark or swap the box for "Internal reminder".`,
    });
  }
}


function validateSurface(
  graph: FlowGraph,
  surface: FollowupFlowSurface,
  errors: PublishValidationError[],
  scriptLocal?: RoteiroDoPublish,
): void {
  const allowed = new Set<NodeType>(NOS_DA_SUPERFICIE[surface]);
  for (const n of [...graph.nodes].sort(byId)) {
    if (!allowed.has(n.type)) {
      errors.push({
        node_id: n.id,
        code: 'no_fora_da_superficie',
        message:
          surface === 'atendimento'
            ? `The box "${n.label}" doesn't belong to a support script — use Question, Skill and End.`
            : `The box "${n.label}" belongs to a support script and doesn't run in a follow-up.`,
      });
    }
  }
  if (surface !== 'atendimento') return;

  const outputs = new Map<string, number>();
  for (const e of graph.edges) {
    outputs.set(e.source, (outputs.get(e.source) ?? 0) + 1);
    if (e.condition.type !== 'always') {
      errors.push({
        node_id: e.source,
        code: 'roteiro_ramificado',
        message: 'In a support script the boxes are linked directly, without a condition.',
      });
    }
  }
  for (const [origin, n] of [...outputs.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    if (n > 1) {
      errors.push({
        node_id: origin,
        code: 'roteiro_ramificado',
        message: 'A support script follows a single line: each box links to one next box.',
      });
    }
  }
  const keys = new Map<string, string>();
  for (const n of [...graph.nodes].sort(byId)) {
    if (n.type !== 'collect') continue;
    const owner = keys.get(n.config.key);
    if (owner !== undefined) {
      errors.push({
        node_id: n.id,
        code: 'campo_repetido',
        message: `The field "${n.config.key}" is already asked in another box — each question saves a different field.`,
      });
    } else {
      keys.set(n.config.key, n.id);
    }
  }
  if (scriptLocal) {
    const cycle = cycleOfChaining(graph, scriptLocal);
    if (cycle) {
      const endLocal2 = [...graph.nodes].sort(byId).find((n) => proximosDoGrafo({ nodes: [n] }).length > 0);
      errors.push({
        node_id: endLocal2?.id ?? null,
        code: 'roteiro_em_ciclo',
        message: `The "on completion" comes back to this script through the chain (${['este roteiro', ...cycle].join(' → ')}) — the customer would answer the same questions endlessly. Choose another script or "Nothing".`,
      });
    }
  }
}

const LONG_WAIT_THRESHOLD_MS = 86_400_000; // 24h
const MIN_CYCLE_WAIT_MS = 300_000; // 5min
const MAX_PATH_STEPS = 30;




export const CONTA_NO_TETO: Record<NodeType, boolean> = {

  action: true,
  collect: true,
  skill: true,

  wait: true,
  ai_classify: true,
  match_reply: true,

  trigger: false,
  condition: false, // decide o caminho
  repeat: false, // conta as voltas
  internal_task: false,
  move_lead: false, // move o card no funil
  edit_lead_tag: false, // grava tag no lead
  end: false, // desfecho
};

function waitMs(config: Extract<FlowNode, { type: 'wait' }>['config']): number {
  return config.mode === 'fixed' ? config.duration_ms : config.max_ms;
}

/** A wait node whose duration meets the 5min floor required to break a cycle. */
function isSufficientWaitNode(node: FlowNode): boolean {
  if (node.type === 'match_reply') return node.config.grace_timeout_ms >= MIN_CYCLE_WAIT_MS;
  if (node.type !== 'wait') return false;
  return node.config.mode === 'fixed'
    ? node.config.duration_ms >= MIN_CYCLE_WAIT_MS
    : node.config.min_ms >= MIN_CYCLE_WAIT_MS;
}

function buildOutEdges(edges: FlowEdge[]): Map<string, FlowEdge[]> {
  const map = new Map<string, FlowEdge[]>();
  for (const edge of edges) {
    const list = map.get(edge.source);
    if (list) list.push(edge);
    else map.set(edge.source, [edge]);
  }
  return map;
}

function bfsReachable(startIds: string[], outEdges: Map<string, FlowEdge[]>): Set<string> {
  const visited = new Set<string>(startIds);
  const queue = [...startIds];
  while (queue.length > 0) {
    const id = queue.shift()!;
    for (const edge of outEdges.get(id) ?? []) {
      if (!visited.has(edge.target)) {
        visited.add(edge.target);
        queue.push(edge.target);
      }
    }
  }
  return visited;
}

/**
 * Tarjan strongly-connected-components. Returned components are in the
 * algorithm's natural finishing order, which is the REVERSE of a topological …
 */
function stronglyConnectedComponents(
  nodeIds: string[],
  outEdges: Map<string, FlowEdge[]>
): string[][] {
  let index = 0;
  const indices = new Map<string, number>();
  const lowlink = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const components: string[][] = [];

  function strongconnect(v: string) {
    indices.set(v, index);
    lowlink.set(v, index);
    index++;
    stack.push(v);
    onStack.add(v);

    for (const edge of outEdges.get(v) ?? []) {
      const w = edge.target;
      if (!indices.has(w)) {
        strongconnect(w);
        lowlink.set(v, Math.min(lowlink.get(v)!, lowlink.get(w)!));
      } else if (onStack.has(w)) {
        lowlink.set(v, Math.min(lowlink.get(v)!, indices.get(w)!));
      }
    }

    if (lowlink.get(v) === indices.get(v)) {
      const component: string[] = [];
      let w: string;
      do {
        w = stack.pop()!;
        onStack.delete(w);
        component.push(w);
      } while (w !== v);
      components.push(component);
    }
  }

  for (const id of nodeIds) {
    if (!indices.has(id)) strongconnect(id);
  }
  return components;
}

/**
 * Whether a component (as returned by stronglyConnectedComponents) is an
 * actual cycle in `outEdges`:
 */
function isCycleComponent(component: string[], outEdges: Map<string, FlowEdge[]>): boolean {
  if (component.length > 1) return true;
  const onlyId = component[0]!; // Tarjan never yields an empty component
  return (outEdges.get(onlyId) ?? []).some((e) => e.target === onlyId);
}

/**
 * SCC condensation + topological forward sweep from the trigger, computing —
 * per component reachable from it — the MAX accumulated wait (fixed -> …
 */
function analyzeCondensedPaths(
  startId: string,
  nodes: FlowNode[],
  nodesById: Map<string, FlowNode>,
  outEdges: Map<string, FlowEdge[]>
): { longWaitNodeIds: Set<string>; maxStepsExceeded: boolean } {
  const longWaitNodeIds = new Set<string>();
  let maxStepsExceeded = false;

  const components = stronglyConnectedComponents(
    nodes.map((n) => n.id),
    outEdges
  );
  const componentIndexById = new Map<string, number>();
  components.forEach((comp, idx) => comp.forEach((id) => componentIndexById.set(id, idx)));

  const waitWeight = components.map((comp) =>
    comp.reduce((sum, id) => {
      const node = nodesById.get(id);
      return node && node.type === 'wait' ? sum + waitMs(node.config) : sum;
    }, 0)
  );


  const stepWeight = components.map((comp) =>
    comp.reduce((sum, id) => {
      const node = nodesById.get(id);
      return node !== undefined && CONTA_NO_TETO[node.type] ? sum + 1 : sum;
    }, 0)
  );

  const condOut = new Map<number, Set<number>>();
  for (const edgeList of outEdges.values()) {
    for (const edge of edgeList) {
      const cu = componentIndexById.get(edge.source);
      const cv = componentIndexById.get(edge.target);
      if (cu === undefined || cv === undefined || cu === cv) continue;
      const succs = condOut.get(cu);
      if (succs) succs.add(cv);
      else condOut.set(cu, new Set([cv]));
    }
  }

  const startComp = componentIndexById.get(startId);
  if (startComp === undefined) return { longWaitNodeIds, maxStepsExceeded };

  const arriveWait = new Map<number, number>([[startComp, 0]]);
  const arriveSteps = new Map<number, number>([[startComp, 0]]);

  // components[] is in reverse-topological (Tarjan finishing) order; walking
  // it back-to-front visits every predecessor component before its successors.
  for (let idx = components.length - 1; idx >= 0; idx--) {
    const arrivedWait = arriveWait.get(idx);
    if (arrivedWait === undefined) continue; // not reachable from the trigger
    const arrivedSteps = arriveSteps.get(idx)!;

    const totalWait = arrivedWait + waitWeight[idx]!;
    const totalSteps = arrivedSteps + stepWeight[idx]!;

    if (totalSteps > MAX_PATH_STEPS) maxStepsExceeded = true;

    for (const id of components[idx]!) {
      const node = nodesById.get(id);
      if (
        node &&
        node.type === 'action' &&
        node.config.mode === 'ai_message' &&
        !node.config.fallback_template_id &&
        totalWait >= LONG_WAIT_THRESHOLD_MS
      ) {
        longWaitNodeIds.add(id);
      }
    }

    for (const succ of condOut.get(idx) ?? []) {
      arriveWait.set(succ, Math.max(arriveWait.get(succ) ?? -Infinity, totalWait));
      arriveSteps.set(succ, Math.max(arriveSteps.get(succ) ?? -Infinity, totalSteps));
    }
  }

  return { longWaitNodeIds, maxStepsExceeded };
}

function byId(a: { id: string }, b: { id: string }): number {
  return a.id.localeCompare(b.id);
}


const CAP_OF_RETURNS = 1_000_000;

export interface CustoNoMotorDoFluxo {

  total: number;

  cicloDeRepeat: { node_id: string; voltas: number; peso: number } | null;
}


export function custoNoMotorDoFluxo(graph: FlowGraph): CustoNoMotorDoFluxo {
  const withoutCycle: CustoNoMotorDoFluxo = { total: 0, cicloDeRepeat: null };
  const nodesById = new Map(graph.nodes.map((n) => [n.id, n]));
  const outEdges = buildOutEdges(graph.edges);
  const trigger = graph.nodes.find((n) => n.type === 'trigger');
  if (!trigger) return withoutCycle;

  const components = stronglyConnectedComponents(
    graph.nodes.map((n) => n.id),
    outEdges
  );
  const componentIndexById = new Map<string, number>();
  components.forEach((comp, idx) => comp.forEach((id) => componentIndexById.set(id, idx)));

  const inCycle = components.map((comp) => isCycleComponent(comp, outEdges));


  const weight = components.map((comp) =>
    comp.reduce((sum, id) => {
      const node = nodesById.get(id);
      return sum + (node ? CUSTO_NO_MOTOR[node.type] : 0);
    }, 0)
  );

  const returns = components.map((comp, idx) => {
    if (!inCycle[idx]) return 1;
    let returnsDeclared = 1;
    for (const id of comp) {
      const node = nodesById.get(id);
      if (node?.type === 'repeat') {
        returnsDeclared = Math.min(returnsDeclared * node.config.max_count, CAP_OF_RETURNS);
      }
    }
    return returnsDeclared;
  });


  const passOfRepeat = components.map((comp, idx) => {
    if (!inCycle[idx]) return 0;
    return comp.reduce((sum, id) => {
      const node = nodesById.get(id);
      return node?.type === 'repeat' ? sum + CUSTO_NO_MOTOR.repeat : sum;
    }, 0);
  });

  const costOfComponent = components.map((_, idx) => weight[idx]! * returns[idx]! + passOfRepeat[idx]!);

  const detailOfCycle = components.map((comp, idx) => {
    if (!inCycle[idx]) return null;
    const repeatId = comp.filter((id) => nodesById.get(id)?.type === 'repeat').sort()[0];
    if (repeatId === undefined) return null;
    return { node_id: repeatId, voltas: returns[idx]!, peso: weight[idx]! };
  });

  const condOut = new Map<number, Set<number>>();
  for (const edgeList of outEdges.values()) {
    for (const edge of edgeList) {
      const cu = componentIndexById.get(edge.source);
      const cv = componentIndexById.get(edge.target);
      if (cu === undefined || cv === undefined || cu === cv) continue;
      const succs = condOut.get(cu);
      if (succs) succs.add(cv);
      else condOut.set(cu, new Set([cv]));
    }
  }

  const startComp = componentIndexById.get(trigger.id);
  if (startComp === undefined) return withoutCycle;


  if (inCycle[startComp]) return withoutCycle;

  const arrivesIn = new Map<number, number>([[startComp, 0]]);


  const cycleInPath = new Map<number, CustoNoMotorDoFluxo['cicloDeRepeat']>([[startComp, null]]);
  let total = 0;
  let cycleOfRepeat: CustoNoMotorDoFluxo['cicloDeRepeat'] = null;



  for (let idx = components.length - 1; idx >= 0; idx--) {
    const arrived = arrivesIn.get(idx);
    if (arrived === undefined) continue;
    const costHere = arrived + costOfComponent[idx]!;

    const inherited = cycleInPath.get(idx) ?? null;
    const detail = detailOfCycle[idx];
    const cycleHere =
      detail && (inherited === null || detail.peso * detail.voltas > inherited.peso * inherited.voltas)
        ? detail
        : inherited;

    if (costHere > total) {
      total = costHere;
      cycleOfRepeat = cycleHere;
    }

    for (const succ of condOut.get(idx) ?? []) {
      if (costHere > (arrivesIn.get(succ) ?? -Infinity)) {
        arrivesIn.set(succ, costHere);
        cycleInPath.set(succ, cycleHere);
      }
    }
  }

  return { total, cicloDeRepeat: cycleOfRepeat };
}



function coverBranches(
  node: FlowNode,
  outgoing: FlowEdge[],
  errors: PublishValidationError[],
  names: NomesDeValor
): void {
  for (const branch of nodeBranches(node)) {
    if (outgoing.some((e) => branchIdForCondition(node, e.condition) === branch.id)) continue;
    if (branch.kind === 'fallback') {
      errors.push({
        node_id: node.id,
        code: 'missing_always_fallback',
        branch_id: branch.id,
        message: `Node "${node.id}" doesn't have the escape exit: a lead that doesn't fit any exit gets stuck here.`,
      });
      continue;
    }
    errors.push({
      node_id: node.id,
      code: 'missing_branch_edge',
      branch_id: branch.id,
      message: `Node "${node.id}": the exit "${rotuloDoRamo(branch, names)}" isn't connected to anything.`,
    });
  }
}


function checkStageDestination(
  node: Extract<FlowNode, { type: 'move_lead' }>,
  context: ContextoDoPublish,
  errors: PublishValidationError[]
): void {
  const destination = node.config.stage_id.trim();
  const anchor = { node_id: node.id };
  if (destination === '') {
    errors.push({
      ...anchor,
      code: 'etapa_destino_ausente',
      message: `The box "${node.label}" has no destination stage — choose where the card goes.`,
    });
    return;
  }
  if (context.etapas === undefined) return;
  const stage = context.etapas.get(destination);
  if (stage === undefined) {
    errors.push({
      ...anchor,
      code: 'etapa_destino_ausente',
      message: `The box "${node.label}" points to a stage that no longer exists — choose the stage from the list.`,
    });
    return;
  }
  if (stage.arquivada) {
    errors.push({
      ...anchor,
      code: 'etapa_destino_arquivada',
      message: `The box "${node.label}" moves to the archived stage "${stage.nome}" — choose an active stage.`,
    });
  }
  if (!stage.isPerda) return;
  const reason = (node.config.lost_reason ?? '').trim();
  if (reason === '') {
    errors.push({
      ...anchor,
      code: 'motivo_da_perda_ausente',
      message: `The box "${node.label}" moves to the loss stage "${stage.nome}" — choose the loss reason in the block before publishing.`,
    });
    return;
  }
  const outsideOfVocabulary = recusaDeMotivoForaDoVocabulario({
    motivo: reason,
    settingsDoFunil: stage.settingsDoFunil,
  });
  if (outsideOfVocabulary) {
    errors.push({
      ...anchor,
      code: 'motivo_da_perda_invalido',
      message: `The box "${node.label}" has a loss reason that isn't in this pipeline's list — choose one of the configured reasons.`,
    });
  }
}


function checkTags(
  node: Extract<FlowNode, { type: 'edit_lead_tag' }>,
  errors: PublishValidationError[]
): void {
  const tags = node.config.tags.map((t) => t.trim());
  if (tags.length === 0 || tags.some((t) => t === '')) {
    errors.push({
      node_id: node.id,
      code: 'tag_ausente',
      message: `The box "${node.label}" has no tag to save — write at least one tag.`,
    });
  }
}


function checkRules(
  node: Extract<FlowNode, { type: 'condition' }>,
  contextLocal: ContextoDoPublish,
  errors: PublishValidationError[]
): void {
  node.config.checks.forEach((check, i) => {
    const rule = `Rule ${i + 1}`;
    const anchorLocal = {
      node_id: node.id,
      ...(node.config.branching === 'per_check' && check.id !== undefined ? { branch_id: check.id } : {}),
    };
    const valueLocal = String(check.value).trim();



    if (check.field === 'lead_date') {
      const keyLocal = (check.key ?? '').trim();
      if (keyLocal === '') {
        errors.push({
          ...anchorLocal,
          code: 'campo_de_data_ausente',
          message: `${rule}: choose the deal field that holds the date.`,
        });
        return;
      }


      const days = valueLocal === "" ? Number.NaN : Number(valueLocal);
      if (!Number.isInteger(days) || days < 0) {
        errors.push({
          ...anchorLocal,
          code: 'check_value_not_number',
          message: `${rule}: the deadline in days is a number from 0 up (0 includes today).`,
        });
      }
      return;
    }

    if (valueLocal === '') {
      errors.push({ ...anchorLocal, code: 'empty_check_value', message: `${rule} without a value: fill it in or remove the rule.` });
      return;
    }

    if (check.field === 'steps_taken' && !Number.isFinite(Number(valueLocal))) {
      errors.push({
        ...anchorLocal,
        code: 'check_value_not_number',
        message: `${rule}: “${valueLocal}” isn't a number of steps.`,
      });
      return;
    }
    if (check.field !== 'lead_stage' || contextLocal.etapas === undefined) return;

    const stageLocal = contextLocal.etapas.get(valueLocal);
    if (stageLocal === undefined) {
      errors.push({
        ...anchorLocal,
        code: 'check_stage_not_found',


        message: UUID_RX.test(valueLocal)
          ? `${rule}: the chosen stage no longer exists — choose the stage from the list.`
          : `${rule}: “${valueLocal}” isn't a pipeline stage — choose the stage from the list.`,
      });
      return;
    }
    if (stageLocal.arquivada) {
      errors.push({
        ...anchorLocal,
        code: 'check_stage_archived',


        message: `${rule}: the stage “${stageLocal.nome}” was archived and is no longer on the board — choose an active stage.`,
      });
    }
  });
}

const UUID_RX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function validateFlowForPublish(
  graph: FlowGraph,
  contextLocal2: ContextoDoPublish = {}
): PublishValidationResult {
  const { nodes, edges } = graph;
  const errors: PublishValidationError[] = [];
  const surface = contextLocal2.surface ?? 'followup';
  validateSurface(graph, surface, errors, contextLocal2.roteiro);
  validateOnlyInternal(graph, surface, errors);
  const stages = contextLocal2.etapas;
  const namesLocal: NomesDeValor = stages ? { etapa: (id) => stages.get(id)?.nome ?? null } : {};
  const nodesById = new Map(nodes.map((n) => [n.id, n]));
  const outEdges = buildOutEdges(edges);
  const inEdges = buildOutEdges(edges.map((e) => ({ ...e, source: e.target, target: e.source })));

  const triggers = nodes.filter((n) => n.type === 'trigger');
  if (triggers.length === 0) {
    errors.push({
      node_id: null,
      code: 'no_trigger',
      message: 'The flow needs exactly one trigger node.',
    });
  }
  if (triggers.length > 1) {
    for (const extra of triggers.slice(1)) {
      errors.push({
        node_id: extra.id,
        code: 'multiple_triggers',
        message: `Duplicate trigger node: "${extra.id}".`,
      });
    }
  }

  const startTrigger = triggers[0];
  if (startTrigger) {
    const reachable = bfsReachable([startTrigger.id], outEdges);
    for (const node of [...nodes].sort(byId)) {
      if (!reachable.has(node.id)) {
        errors.push({
          node_id: node.id,
          code: 'unreachable_node',
          message: `Node "${node.id}" isn't reachable from the trigger.`,
        });
      }
    }

    const endNodes = nodes.filter((n) => n.type === 'end');
    const canReachEnd = bfsReachable(endNodes.map((n) => n.id), inEdges);
    for (const node of [...nodes].sort(byId)) {
      if (reachable.has(node.id) && !canReachEnd.has(node.id)) {
        errors.push({
          node_id: node.id,
          code: 'no_end_path',
          message: `Node "${node.id}" has no path to an end node.`,
        });
      }
    }

    const { longWaitNodeIds, maxStepsExceeded } = analyzeCondensedPaths(
      startTrigger.id,
      nodes,
      nodesById,
      outEdges
    );
    const requiresModel = contextLocal2.exigeModeloForaDaJanela !== false;
    for (const id of requiresModel ? [...longWaitNodeIds].sort() : []) {
      errors.push({
        node_id: id,
        code: 'long_wait_needs_template',
        message: `Node "${id}" piles up ≥24h of waiting and needs fallback_template_id.`,
      });
    }
    if (maxStepsExceeded) {
      errors.push({
        node_id: null,
        code: 'max_steps_exceeded',
        message: `The longest path from the trigger goes over ${MAX_PATH_STEPS} steps the customer feels (message, question, skill and wait) — remove one touch from the cadence.`,
      });
    }



    if (surface !== 'atendimento') {
      const { total: costInEngine, cicloDeRepeat: cycleOfRepeatLocal } = custoNoMotorDoFluxo(graph);
      if (costInEngine > TETO_DE_PASSOS_DO_MOTOR) {


        const repeatThatWeighs = cycleOfRepeatLocal && cycleOfRepeatLocal.voltas > 1 ? cycleOfRepeatLocal : null;
        const labelOfRepeat = repeatThatWeighs
          ? graph.nodes.find((n) => n.id === repeatThatWeighs.node_id)?.label ?? repeatThatWeighs.node_id
          : null;
        errors.push({
          node_id: null,
          code: 'max_engine_steps_exceeded',
          message: `This flow's longest path costs ${costInEngine} steps in the engine (the clock counts each tick: trigger, message, wait and record) and it gives up on the enrollment after ${TETO_DE_PASSOS_DO_MOTOR} — the re-engagement would die halfway, without reaching the end.${repeatThatWeighs
              ? ` The stretch the box "${labelOfRepeat}" repeats costs ${repeatThatWeighs.peso} steps per round and it allows up to ${repeatThatWeighs.voltas} rounds — reduce the rounds or remove a touch from inside the repeat.`
              : ' Shorten the cadence.'}`,
        });
      }
    }
  }



  for (const node of [...nodes].sort(byId)) {
    if (node.type !== 'wait') continue;
    const cfg = node.config;
    if (cfg.mode !== 'fixed' || cfg.immune_to_reply !== true) continue;
    if (cfg.duration_ms < LONG_WAIT_THRESHOLD_MS) {
      errors.push({
        node_id: node.id,
        code: 'immune_wait_too_short',
        message: `Node "${node.id}" is immune to replies and needs at least 24h of waiting.`,
      });
    }
  }



  for (const node of [...nodes].sort(byId)) {
    if (node.type !== 'wait' || node.config.mode !== 'fixed') continue;
    const time = node.config.ate_o_horario;
    if (time === undefined || horarioDaEsperaValido(time)) continue;
    errors.push({
      node_id: node.id,
      code: 'horario_da_espera_invalido',
      message: `Node "${node.id}": the wait's hours need at least one day and a start before the end.`,
    });
  }



  for (const node of [...nodes].sort(byId)) {
    if (node.type !== 'condition' || node.config.branching !== 'per_check') continue;
    const outgoing = outEdges.get(node.id) ?? [];

    coverBranches(node, outgoing, errors, namesLocal);
  }

  for (const node of [...nodes].sort(byId)) {
    if (node.type === 'condition') checkRules(node, contextLocal2, errors);
  }



  for (const node of [...nodes].sort(byId)) {
    if (node.type === 'move_lead') checkStageDestination(node, contextLocal2, errors);
    if (node.type === 'edit_lead_tag') checkTags(node, errors);
    if (node.type === 'action' && contextLocal2.modelos !== undefined) {
      const { prontos: ready, doCanal: ofChannel } = contextLocal2.modelos;
      const cfg = node.config;
      const missing =
        cfg.mode === 'template'
          ? !!cfg.template_id && !ready.has(cfg.template_id) && !ofChannel.has(cfg.template_id)
          : cfg.mode === 'ai_message' && !!cfg.fallback_template_id && !ofChannel.has(cfg.fallback_template_id);
      if (missing) {
        errors.push({ node_id: node.id, code: 'modelo_inexistente', message: MENSAGEM_MODELO_INEXISTENTE });
      }
    }
  }

  for (const node of [...nodes].sort(byId)) {
    if (node.type !== 'ai_classify' && node.type !== 'match_reply' && node.type !== 'repeat') continue;
    const outgoing = outEdges.get(node.id) ?? [];

    if (node.type === 'match_reply' || node.type === 'repeat' || node.config.branches !== undefined) {
      coverBranches(node, outgoing, errors, namesLocal);
      if (node.type === 'repeat') continue;
      if (node.config.grace_timeout_ms < 900_000) {
        errors.push({
          node_id: node.id,
          code: 'grace_too_short',
          message: `Node "${node.id}" has grace_timeout_ms below the minimum of 15min.`,
        });
      }
      continue;
    }

    for (const cls of node.config.classes) {
      const hasEdge = outgoing.some(
        (e) => e.condition.type === 'class_match' && e.condition.value === cls
      );
      if (!hasEdge) {
        errors.push({
          node_id: node.id,
          code: 'missing_class_edge',
          message: `Node "${node.id}" has no class_match edge for the class "${cls}".`,
        });
      }
    }

    const hasInReply = outgoing.some(
      (e) => e.condition.type === 'class_match' && e.condition.value === 'no_reply'
    );
    if (!hasInReply) {
      errors.push({
        node_id: node.id,
        code: 'missing_no_reply_edge',
        message: `Node "${node.id}" has no class_match edge for "no_reply".`,
      });
    }

    const hasAlways = outgoing.some((e) => e.condition.type === 'always');
    if (!hasAlways) {
      errors.push({
        node_id: node.id,
        code: 'missing_always_fallback',
        message: `Node "${node.id}" has no fallback "always" edge.`,
      });
    }

    if (node.config.grace_timeout_ms < 900_000) {
      errors.push({
        node_id: node.id,
        code: 'grace_too_short',
        message: `Node "${node.id}" has grace_timeout_ms below the minimum of 15min.`,
      });
    }
  }

  // cycle_without_wait — exact, not an approximation: a directed cycle with no
  // sufficient-wait node exists IFF removing every sufficient-wait node still …
  const sufficientWaitIds = new Set(nodes.filter(isSufficientWaitNode).map((n) => n.id));
  const remainingIds = nodes.map((n) => n.id).filter((id) => !sufficientWaitIds.has(id));
  const remainingEdges = edges.filter(
    (e) => !sufficientWaitIds.has(e.source) && !sufficientWaitIds.has(e.target)
  );
  const remainingOutEdges = buildOutEdges(remainingEdges);
  const cycleComponents = stronglyConnectedComponents(remainingIds, remainingOutEdges);
  for (const component of cycleComponents) {
    if (!isCycleComponent(component, remainingOutEdges)) continue;
    const nodeId = [...component].sort()[0]!;
    errors.push({
      node_id: nodeId,
      code: 'cycle_without_wait',
      message: `Cycle without a minimum wait of 5min detected (contains "${nodeId}").`,
    });
  }

  const warnings = avisosDoGatilho(contextLocal2.trigger);

  if (errors.length === 0) {
    return warnings.length > 0 ? { ok: true, warnings } : { ok: true };
  }

  errors.sort((a, b) => {
    const rankDiff = PUBLISH_ERROR_CODES.indexOf(a.code) - PUBLISH_ERROR_CODES.indexOf(b.code);
    if (rankDiff !== 0) return rankDiff;
    return (a.node_id ?? '').localeCompare(b.node_id ?? '');
  });

  return warnings.length > 0 ? { ok: false, errors, warnings } : { ok: false, errors };
}
