
import { configAoSalvarDaTela } from "@/lib/automation/config-ao-salvar";
import { horasDoIntervaloDaTela, horasDoIntervaloNaConfig } from "@/lib/automation/limite-por-contato";
import {
  GATILHO_DE_DATA_DO_FUNIL,
  configDoGatilhoDeData,
} from "@/lib/automation/gatilho-de-data-do-funil";
import {
  GATILHO_ETAPA_PARADA,
  GATILHO_SILENCIO,
  configDaEtapaParada,
  configDoSilencio,
  type DirecaoDoSilencio,
} from "@/lib/automation/gatilhos-de-tempo";
import {
  MENSAGEM_DO_LACO_DE_LEAD,
  MENSAGEM_DO_RODIZIO_FORA_DO_LUGAR,
  acoesQueFechamLaco,
  createAutomationRuleSchema,
  type CreateAutomationRuleInput,
} from "@/lib/schemas/webhooks";
import {
  contarCondicoes,
  ehCondicaoDeCampo,
  MAXIMO_DE_CONDICOES,
  OPERADORES_SEM_VALOR,
  type Conditions,
  type ConditionNode,
  type ConditionOp,
} from "@/lib/automation/conditions";


export type OperadorDaCondicao = ConditionOp;


export type LinhaDeCondicao = {
  field: string;
  op: OperadorDaCondicao;
  value: string;
  avancado?: boolean;
};


export function linhasDeCondicoes(conditions: Conditions): LinhaDeCondicao[] {
  const flatten = (nodes: readonly ConditionNode[]): LinhaDeCondicao[] =>
    nodes.flatMap((inValue) =>
      ehCondicaoDeCampo(inValue)
        ? [{ field: inValue.field, op: inValue.op, value: inValue.value }]
        : flatten(inValue.all ?? inValue.any ?? []),
    );
  return flatten(Array.isArray(conditions) ? conditions : (conditions.all ?? conditions.any ?? []));
}


export function oDesenhoEditaAsCondicoes(conditions: Conditions): boolean {
  return Array.isArray(conditions) && conditions.every(ehCondicaoDeCampo);
}


export type TelaDoGatilho = {

  fonte: string | null;

  umaVezPorContato: boolean;

  repetirAposHoras: string;
  data: { pipeline_id: string; campo: string; dias: string };
  tempo: { dias: string; direcao: DirecaoDoSilencio; proteger_pela_agenda: boolean };
};

export type AcaoDaRegra = { type: string; config: Record<string, unknown> };


type WithProblems = { problemas?: ProblemaDoDesenho[] };
export type DadosDoGatilho = { kind: "gatilho"; evento: string; tela: TelaDoGatilho } & WithProblems;
export type DadosDasCondicoes = {
  kind: "condicoes";
  linhas: LinhaDeCondicao[];

  grupoPreservado?: Conditions;
} & WithProblems;
export type DadosDaAcao = { kind: "acao"; acao: AcaoDaRegra } & WithProblems;
export type DadosDaCaixa = DadosDoGatilho | DadosDasCondicoes | DadosDaAcao;
export type TipoDeCaixa = DadosDaCaixa["kind"];


export type CaixaDoDesenho = {
  id: string;
  type: TipoDeCaixa;
  position: { x: number; y: number };
  data: DadosDaCaixa;
};
export type LigacaoDoDesenho = { id: string; source: string; target: string };
export type Desenho = { caixas: CaixaDoDesenho[]; ligacoes: LigacaoDoDesenho[] };


export type RegraGravada = {
  trigger_event: string;
  trigger_config: Record<string, unknown> | null;
  conditions: Conditions;
  actions: AcaoDaRegra[];
};

export type CorpoDaRegra = {
  name: string;
  trigger_event: string;

  conditions: Conditions;
  actions: AcaoDaRegra[];
  trigger_config: Record<string, unknown>;
};


export type ProblemaDoDesenho = { caixa: string | null; mensagem: string };

export const ID_DO_GATILHO = "gatilho";
export const ID_DAS_CONDICOES = "condicoes";
export const MAXIMO_DE_ACOES = 10;

export { MAXIMO_DE_CONDICOES };
const DEFAULT_DAYS = "7";


export const PROBLEMAS = {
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


export const PROBLEMA_DO_CAMPO: Record<string, string> = {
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




export function telaDoGatilho(config: unknown): TelaDoGatilho {
  const data = configDoGatilhoDeData(config);
  const silence = configDoSilencio(config);
  const time = silence ?? configDaEtapaParada(config);
  const source =
    config && typeof config === "object" && !Array.isArray(config)
      ? (config as Record<string, unknown>).webhook_source_id
      : undefined;
  const limit =
    config && typeof config === "object" && !Array.isArray(config)
      ? (config as Record<string, unknown>).uma_vez_por_contato
      : undefined;


  const interval = horasDoIntervaloNaConfig(config);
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


export function triggerConfigDaTela(
  event: string,
  screen: TelaDoGatilho,
  storedRule: Pick<RegraGravada, "trigger_event" | "trigger_config"> | null,
): Record<string, unknown> {
  const base = {
    gatilhoDaRegra: storedRule?.trigger_event,
    configDaRegra: storedRule?.trigger_config,
    gatilhoDaTela: event,
  };
  const days = (text: string) => (text.trim() === "" ? Number.NaN : Number(text));
  if (event === GATILHO_DE_DATA_DO_FUNIL) {
    return configAoSalvarDaTela({
      ...base,
      configDaTela: { pipeline_id: screen.data.pipeline_id, campo: screen.data.campo, dias: days(screen.data.dias) },
    });
  }
  if (event === GATILHO_SILENCIO || event === GATILHO_ETAPA_PARADA) {
    return configAoSalvarDaTela({
      ...base,
      configDaTela: {
        dias: days(screen.tempo.dias),
        ...(event === GATILHO_SILENCIO ? { direcao: screen.tempo.direcao } : {}),
        proteger_pela_agenda: screen.tempo.proteger_pela_agenda,
      },
    });
  }
  if (event === "lead.created") {

    const hours = horasDoIntervaloDaTela(screen.repetirAposHoras, screen.umaVezPorContato);
    const config = configAoSalvarDaTela({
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


  return configAoSalvarDaTela({ ...base, configDaTela: {} });
}




export function desenhoDaRegra(rule: RegraGravada | null): Desenho {
  const boxes: CaixaDoDesenho[] = [
    {
      id: ID_DO_GATILHO,
      type: "gatilho",
      position: { x: 0, y: 0 },
      data: { kind: "gatilho", evento: rule?.trigger_event ?? "", tela: telaDoGatilho(rule?.trigger_config ?? null) },
    },
  ];
  const calls: LigacaoDoDesenho[] = [];
  let previous = ID_DO_GATILHO;
  const enable = (destination: string) => {
    calls.push({ id: `ligacao-${calls.length + 1}`, source: previous, target: destination });
    previous = destination;
  };
  if (rule) {
    const editable = oDesenhoEditaAsCondicoes(rule.conditions);


    if (!editable || contarCondicoes(rule.conditions) > 0) {
      boxes.push({
        id: ID_DAS_CONDICOES,
        type: "condicoes",
        position: { x: 0, y: 0 },
        data: {
          kind: "condicoes",
          linhas: linhasDeCondicoes(rule.conditions),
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




export type ExtrasDaTela = { etapa?: string; eventoDaRegra?: string };
export type CaixaNaTela = {
  id: string;
  type?: TipoDeCaixa;
  position: { x: number; y: number };
  data: DadosDaCaixa & ExtrasDaTela;
};


export function desenhoDaTela(
  nodes: readonly CaixaNaTela[],
  calls: readonly LigacaoDoDesenho[],
): Desenho {
  return {
    caixas: nodes.map((n) => {
      const { etapa: _stage, eventoDaRegra: _eventOfRule, problemas: _problems, ...data } = n.data;
      return { id: n.id, type: n.type ?? n.data.kind, position: n.position, data: data as DadosDaCaixa };
    }),
    ligacoes: calls.map((l) => ({ id: l.id, source: l.source, target: l.target })),
  };
}



export type Percurso = {
  gatilho: CaixaDoDesenho | null;
  condicoes: CaixaDoDesenho | null;

  acoes: CaixaDoDesenho[];

  fila: CaixaDoDesenho[];

  problemas: ProblemaDoDesenho[];
};

const outputOf = (d: Desenho, id: string) => d.ligacoes.find((l) => l.source === id);
const boxOf = (d: Desenho, id: string) => d.caixas.find((c) => c.id === id);


export function percorrer(design: Desenho): Percurso {
  const problems: ProblemaDoDesenho[] = [];
  const trigger = design.caixas.find((c) => c.data.kind === "gatilho") ?? null;
  if (!trigger) {
    return { gatilho: null, condicoes: null, acoes: [], fila: [], problemas: [{ caixa: null, mensagem: PROBLEMAS.semGatilho }] };
  }
  for (const c of design.caixas) {
    if (design.ligacoes.filter((l) => l.target === c.id).length > 1) {
      problems.push({ caixa: c.id, mensagem: PROBLEMAS.duasEntradas });
    }
  }
  const seen = new Set([trigger.id]);
  const queue: CaixaDoDesenho[] = [trigger];
  const actions: CaixaDoDesenho[] = [];
  let conditionsLocal: CaixaDoDesenho | null = null;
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
      problems.push({ caixa: next.id, mensagem: PROBLEMAS.circulo });
      break;
    }
    seen.add(next.id);
    queue.push(next);
    if (next.data.kind === "condicoes") problems.push({ caixa: next.id, mensagem: PROBLEMAS.condicoesForaDoLugar });
    else if (next.data.kind === "acao") actions.push(next);
    else break;
    call = outputOf(design, next.id);
    next = call ? boxOf(design, call.target) : undefined;
  }
  for (const c of design.caixas) {
    if (!seen.has(c.id)) problems.push({ caixa: c.id, mensagem: PROBLEMAS.foraDaAutomacao });
  }
  if (actions.length === 0) problems.push({ caixa: (conditionsLocal ?? trigger).id, mensagem: PROBLEMAS.semAcao });
  if (actions.length > MAXIMO_DE_ACOES) problems.push({ caixa: actions[MAXIMO_DE_ACOES]!.id, mensagem: PROBLEMAS.acoesDemais });
  return { gatilho: trigger, condicoes: conditionsLocal, acoes: actions, fila: queue, problemas: problems };
}




export function corpoDoDesenho(
  entry: { nome: string; desenho: Desenho; regraGravada: RegraGravada | null },
  path: Percurso = percorrer(entry.desenho),
): CorpoDaRegra {
  const trigger = path.gatilho?.data.kind === "gatilho" ? path.gatilho.data : null;
  const event = trigger?.evento ?? "";
  const dataLocal = path.condicoes?.data.kind === "condicoes" ? path.condicoes.data : null;
  const conditions: Conditions =
    dataLocal?.grupoPreservado ??
    (dataLocal?.linhas ?? [])
      .filter((c) => c.field.trim() && (OPERADORES_SEM_VALOR.has(c.op) || c.value.trim()))
      .map((c) => ({
        field: c.field.trim(),
        op: c.op,
        value: OPERADORES_SEM_VALOR.has(c.op) ? "" : c.value.trim(),
      }));
  return {
    name: entry.nome,
    trigger_event: event,
    conditions,
    actions: path.acoes.map((c) => (c.data as DadosDaAcao).acao),
    trigger_config: trigger ? triggerConfigDaTela(event, trigger.tela, entry.regraGravada) : {},
  };
}

type Refusal = { path: ReadonlyArray<PropertyKey>; code: string; message: string };

function problemOfRefusal(refusal: Refusal, path: Percurso): ProblemaDoDesenho | null {
  const [root, index, ...rest] = refusal.path;
  const trigger = path.gatilho?.id ?? null;
  if (root === "name") return { caixa: null, mensagem: PROBLEMAS.semNome };
  if (root === "trigger_event") return { caixa: trigger, mensagem: PROBLEMAS.semEvento };
  if (root === "trigger_config") {

    return { caixa: trigger, mensagem: refusal.code === "custom" ? refusal.message : PROBLEMAS.gatilhoInvalido };
  }
  if (root === "conditions") {


    if (refusal.code === "custom") {
      return { caixa: path.condicoes?.id ?? trigger, mensagem: refusal.message };
    }
    return {
      caixa: path.condicoes?.id ?? trigger,
      mensagem: index === undefined ? PROBLEMAS.condicoesDemais : PROBLEMAS.condicaoGrandeDemais,
    };
  }
  if (root === "actions") {

    if (typeof index !== "number") return null;
    const box = path.acoes[index];
    if (!box) return null;
    const action = (box.data as DadosDaAcao).acao;
    if (action.type === "ai_decide") {


      const ofRotation = refusal.message === MENSAGEM_DO_RODIZIO_FORA_DO_LUGAR;
      return { caixa: box.id, mensagem: ofRotation ? MENSAGEM_DO_RODIZIO_FORA_DO_LUGAR : PROBLEMAS.passoDaIaInvalido };
    }
    const field = rest.find((p): p is string => typeof p === "string" && p !== "config");
    if (field === undefined || field === "type") return { caixa: box.id, mensagem: PROBLEMAS.acaoDesconhecida };
    if (refusal.code === "too_big" && field !== "tags" && field !== "vence_em_dias") {
      return { caixa: box.id, mensagem: PROBLEMAS.campoGrandeDemais };
    }
    return { caixa: box.id, mensagem: PROBLEMA_DO_CAMPO[field] ?? PROBLEMAS.acaoIncompleta };
  }
  return null;
}


export function validarDesenho(entry: {
  nome: string;
  desenho: Desenho;
  regraGravada: RegraGravada | null;
}):
  | { ok: true; corpo: CreateAutomationRuleInput; problemas: [] }
  | { ok: false; corpo: CorpoDaRegra; problemas: ProblemaDoDesenho[] } {
  const path = percorrer(entry.desenho);
  const body = corpoDoDesenho(entry, path);
  const problems = [...path.problemas];
  const event = body.trigger_event;
  const loop = new Set(acoesQueFechamLaco(event, body.actions));
  if (loop.size > 0) {
    for (const box of path.acoes) {
      if (acoesQueFechamLaco(event, [(box.data as DadosDaAcao).acao]).length > 0) {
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


  if (unique.length === 0) unique.push({ caixa: null, mensagem: PROBLEMAS.acaoIncompleta });
  return { ok: false, corpo: body, problemas: unique };
}




export function proximoId(ids: string[], prefix: string): string {
  const largest = ids.reduce((m, id) => {
    const n = new RegExp(`^${prefix}-(\\d+)$`).exec(id)?.[1];
    return n ? Math.max(m, Number(n)) : m;
  }, 0);
  return `${prefix}-${largest + 1}`;
}


export function inserirDepois(design: Desenho, anchorId: string | null, newValue: CaixaDoDesenho): Desenho {
  const path = percorrer(design);
  let anchor: CaixaDoDesenho | null;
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
  const first = proximoId(ids, "ligacao");
  const calls = design.ligacoes.filter((l) => l !== old);
  calls.push({ id: first, source: anchor.id, target: newValue.id });
  if (old) calls.push({ id: proximoId([...ids, first], "ligacao"), source: newValue.id, target: old.target });
  return { caixas: boxes, ligacoes: calls };
}


export function excluirCaixa(design: Desenho, id: string): Desenho {
  const box = boxOf(design, id);
  if (!box || box.data.kind === "gatilho") return design;
  const entry = design.ligacoes.find((l) => l.target === id);
  const output = outputOf(design, id);
  const calls = design.ligacoes.filter((l) => l.source !== id && l.target !== id);
  if (entry && output && entry.source !== output.target) {
    calls.push({ id: proximoId(design.ligacoes.map((l) => l.id), "ligacao"), source: entry.source, target: output.target });
  }
  return { caixas: design.caixas.filter((c) => c.id !== id), ligacoes: calls };
}


export function excluirLigacao(design: Desenho, id: string): Desenho {
  return { caixas: design.caixas, ligacoes: design.ligacoes.filter((l) => l.id !== id) };
}

export const RECUSAS_DE_LIGACAO = {
  noGatilho: "The trigger doesn't receive connections: it's the start of the automation.",
  condicoesDepoisDoGatilho: "Conditions come right after the trigger: they're checked before any action.",
  circulo: "That connection would close a loop: the actions run once, in order.",
} as const;
export const AVISO_LIGACAO_TROCADA =
  "Each box comes from a single place: this box's previous connection was replaced by the new one.";

function reach(design: Desenho, from: string, until: string): boolean {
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


export function ligar(
  design: Desenho,
  origin: string,
  destination: string,
): { ok: true; desenho: Desenho; aviso: string | null } | { ok: false; recusa: string | null } {
  if (origin === destination) return { ok: false, recusa: null };
  const from = boxOf(design, origin);
  const to = boxOf(design, destination);
  if (!from || !to) return { ok: false, recusa: null };
  if (to.data.kind === "gatilho") return { ok: false, recusa: RECUSAS_DE_LIGACAO.noGatilho };
  if (to.data.kind === "condicoes" && from.data.kind !== "gatilho") {
    return { ok: false, recusa: RECUSAS_DE_LIGACAO.condicoesDepoisDoGatilho };
  }
  if (reach(design, destination, origin)) return { ok: false, recusa: RECUSAS_DE_LIGACAO.circulo };
  const changedEntry = design.ligacoes.some((l) => l.target === destination && l.source !== origin);
  const calls = design.ligacoes.filter((l) => l.source !== origin && l.target !== destination);
  calls.push({ id: proximoId(design.ligacoes.map((l) => l.id), "ligacao"), source: origin, target: destination });
  return { ok: true, desenho: { caixas: design.caixas, ligacoes: calls }, aviso: changedEntry ? AVISO_LIGACAO_TROCADA : null };
}



export const LARGURA_DA_CAIXA = 224;
const ESTIMATED_HEIGHT = 88;
const SPACE_VERTICAL = 56;
const UNBOUND_COLUMN = -(LARGURA_DA_CAIXA + 120);


export function organizar(design: Desenho, heights?: ReadonlyMap<string, number>): Desenho {
  const path = percorrer(design);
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
