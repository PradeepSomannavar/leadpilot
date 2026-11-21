/** O DESENHO de uma automação: a mesma regra de sempre, vista como caixas ligadas. */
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

/**
 * O vocabulário de operadores é o MESMO do avaliador e da porta da API
 * (`ConditionOp`, #2727).
 */
export type OperadorDaCondicao = ConditionOp;

/**
 * Uma linha do SE. `avancado` é só da tela (mostrar o caminho digitado em vez
 * da lista): ausente, a tela decide como o editor de hoje decide.
 */
export type LinhaDeCondicao = {
  field: string;
  op: OperadorDaCondicao;
  value: string;
  avancado?: boolean;
};

/** As condições no formato que o DESENHO entende: uma fila de linhas. */
export function linhasDeCondicoes(conditions: Conditions): LinhaDeCondicao[] {
  const achata = (nos: readonly ConditionNode[]): LinhaDeCondicao[] =>
    nos.flatMap((no) =>
      ehCondicaoDeCampo(no)
        ? [{ field: no.field, op: no.op, value: no.value }]
        : achata(no.all ?? no.any ?? []),
    );
  return achata(Array.isArray(conditions) ? conditions : (conditions.all ?? conditions.any ?? []));
}

/** O desenho sabe editar as condições desta regra? */
export function oDesenhoEditaAsCondicoes(conditions: Conditions): boolean {
  return Array.isArray(conditions) && conditions.every(ehCondicaoDeCampo);
}

/**
 * O que a tela do gatilho edita além do evento. São três grupos porque o editor
 * de hoje guarda três estados separados (fonte, data do funil, tempo), e só o do …
 */
export type TelaDoGatilho = {
  /** `null` = qualquer fonte de formulário. */
  fonte: string | null;
  /** "No máximo uma vez por contato" (#2974), do gatilho de contato novo. */
  umaVezPorContato: boolean;
  /**
   * "Não repetir para o mesmo contato por N horas" (#2974, fatia 2), como
   * TEXTO.
   */
  repetirAposHoras: string;
  data: { pipeline_id: string; campo: string; dias: string };
  tempo: { dias: string; direcao: DirecaoDoSilencio; proteger_pela_agenda: boolean };
};

export type AcaoDaRegra = { type: string; config: Record<string, unknown> };

/** Os problemas que o último "salvar" achou nesta caixa — a tela os mostra nela. */
type ComProblemas = { problemas?: ProblemaDoDesenho[] };
export type DadosDoGatilho = { kind: "gatilho"; evento: string; tela: TelaDoGatilho } & ComProblemas;
export type DadosDasCondicoes = {
  kind: "condicoes";
  linhas: LinhaDeCondicao[];
  /**
   * O grupo do topo que o desenho NÃO sabe editar, guardado verbatim (#2727).
   * Presente quando a regra gravada traz `{all}`/`{any}`:
   */
  grupoPreservado?: Conditions;
} & ComProblemas;
export type DadosDaAcao = { kind: "acao"; acao: AcaoDaRegra } & ComProblemas;
export type DadosDaCaixa = DadosDoGatilho | DadosDasCondicoes | DadosDaAcao;
export type TipoDeCaixa = DadosDaCaixa["kind"];

/** Mesma forma de um nó do React Flow, para o canvas não precisar de tradutor. */
export type CaixaDoDesenho = {
  id: string;
  type: TipoDeCaixa;
  position: { x: number; y: number };
  data: DadosDaCaixa;
};
export type LigacaoDoDesenho = { id: string; source: string; target: string };
export type Desenho = { caixas: CaixaDoDesenho[]; ligacoes: LigacaoDoDesenho[] };

/** O que a API devolve de uma regra gravada — só os campos que o desenho lê. */
export type RegraGravada = {
  trigger_event: string;
  trigger_config: Record<string, unknown> | null;
  conditions: Conditions;
  actions: AcaoDaRegra[];
};

export type CorpoDaRegra = {
  name: string;
  trigger_event: string;
  /** A lista de linhas ou o grupo do topo preservado — o que a API recebe. */
  conditions: Conditions;
  actions: AcaoDaRegra[];
  trigger_config: Record<string, unknown>;
};

/** Um problema que impede salvar. `caixa: null` é da automação inteira (o nome). */
export type ProblemaDoDesenho = { caixa: string | null; mensagem: string };

export const ID_DO_GATILHO = "gatilho";
export const ID_DAS_CONDICOES = "condicoes";
export const MAXIMO_DE_ACOES = 10;
/** O teto mora em `conditions.ts`, ao lado do schema que o aplica. */
export { MAXIMO_DE_CONDICOES };
const DIAS_PADRAO = "7";

/**
 * As frases do desenho. Ficam numa tabela para a tela traduzi-las pela mesma
 * chave (`t(PROBLEMAS.x)`), e para o teste conferir a frase sem copiá-la.
 */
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

/** A frase por campo da ação recusado pelo schema — o que a pessoa precisa fazer. */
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

/* ───────────────────────── gatilho ───────────────────────── */

/**
 * O estado da tela do gatilho a partir do que está gravado — pelos MESMOS
 * leitores que a varredura usa (como o editor de hoje faz ao abrir):
 */
export function telaDoGatilho(config: unknown): TelaDoGatilho {
  const data = configDoGatilhoDeData(config);
  const silencio = configDoSilencio(config);
  const tempo = silencio ?? configDaEtapaParada(config);
  const fonte =
    config && typeof config === "object" && !Array.isArray(config)
      ? (config as Record<string, unknown>).webhook_source_id
      : undefined;
  const limite =
    config && typeof config === "object" && !Array.isArray(config)
      ? (config as Record<string, unknown>).uma_vez_por_contato
      : undefined;
  // O intervalo é lido pela régua compartilhada (#2974, fatia 2): o mesmo 1..720
  // inteiro que o motor usa.
  const intervalo = horasDoIntervaloNaConfig(config);
  return {
    fonte: typeof fonte === "string" ? fonte : null,
    umaVezPorContato: limite === true,
    repetirAposHoras: intervalo === null ? "" : String(intervalo),
    data: data
      ? { pipeline_id: data.pipeline_id, campo: data.campo, dias: String(data.dias) }
      : { pipeline_id: "", campo: "", dias: DIAS_PADRAO },
    tempo: {
      dias: tempo ? String(tempo.dias) : DIAS_PADRAO,
      direcao: silencio ? silencio.direcao : "da_equipe",
      proteger_pela_agenda: tempo ? tempo.proteger_pela_agenda : false,
    },
  };
}

/**
 * O `trigger_config` que vai para a API — a mesma montagem do `onSubmit` do
 * editor de hoje, inclusive `configAoSalvarDaTela`:
 */
export function triggerConfigDaTela(
  evento: string,
  tela: TelaDoGatilho,
  regraGravada: Pick<RegraGravada, "trigger_event" | "trigger_config"> | null,
): Record<string, unknown> {
  const base = {
    gatilhoDaRegra: regraGravada?.trigger_event,
    configDaRegra: regraGravada?.trigger_config,
    gatilhoDaTela: evento,
  };
  const dias = (texto: string) => (texto.trim() === "" ? Number.NaN : Number(texto));
  if (evento === GATILHO_DE_DATA_DO_FUNIL) {
    return configAoSalvarDaTela({
      ...base,
      configDaTela: { pipeline_id: tela.data.pipeline_id, campo: tela.data.campo, dias: dias(tela.data.dias) },
    });
  }
  if (evento === GATILHO_SILENCIO || evento === GATILHO_ETAPA_PARADA) {
    return configAoSalvarDaTela({
      ...base,
      configDaTela: {
        dias: dias(tela.tempo.dias),
        ...(evento === GATILHO_SILENCIO ? { direcao: tela.tempo.direcao } : {}),
        proteger_pela_agenda: tela.tempo.proteger_pela_agenda,
      },
    });
  }
  if (evento === "lead.created") {
    // O intervalo mínimo por contato (#2974, fatia 2). Três cuidados:
    const horas = horasDoIntervaloDaTela(tela.repetirAposHoras, tela.umaVezPorContato);
    const config = configAoSalvarDaTela({
      ...base,
      configDaTela: {
        webhook_source_id: tela.fonte,
        // Sempre gravado, ligado OU desligado (#2974): ver o comentário de
        // `TelaDoGatilho.umaVezPorContato` — omitir o `false` impediria …
        uma_vez_por_contato: tela.umaVezPorContato,
        ...(horas !== null ? { repetir_apos_horas: horas } : {}),
      },
    });
    if (horas === null) delete config.repetir_apos_horas;
    return config;
  }
  // Gatilho sem configuração própria: nada é inventado aqui, mas o que a tela
  // NÃO desenha não pode sumir no salvar — `configAoSalvarDaTela` com …
  return configAoSalvarDaTela({ ...base, configDaTela: {} });
}

/* ───────────────────────── regra → desenho ───────────────────────── */

/** As caixas de uma regra gravada, ligadas em fila. `null` = automação nova. */
export function desenhoDaRegra(regra: RegraGravada | null): Desenho {
  const caixas: CaixaDoDesenho[] = [
    {
      id: ID_DO_GATILHO,
      type: "gatilho",
      position: { x: 0, y: 0 },
      data: { kind: "gatilho", evento: regra?.trigger_event ?? "", tela: telaDoGatilho(regra?.trigger_config ?? null) },
    },
  ];
  const ligacoes: LigacaoDoDesenho[] = [];
  let anterior = ID_DO_GATILHO;
  const ligar = (destino: string) => {
    ligacoes.push({ id: `ligacao-${ligacoes.length + 1}`, source: anterior, target: destino });
    anterior = destino;
  };
  if (regra) {
    const editavel = oDesenhoEditaAsCondicoes(regra.conditions);
    // A caixa existe se há condição para mostrar. Um grupo que o desenho não
    // edita entra MESMO vazio (`{any:[]}` é sempre falso):
    if (!editavel || contarCondicoes(regra.conditions) > 0) {
      caixas.push({
        id: ID_DAS_CONDICOES,
        type: "condicoes",
        position: { x: 0, y: 0 },
        data: {
          kind: "condicoes",
          linhas: linhasDeCondicoes(regra.conditions),
          ...(editavel ? {} : { grupoPreservado: regra.conditions }),
        },
      });
      ligar(ID_DAS_CONDICOES);
    }
  }
  (regra?.actions ?? []).forEach((acao, i) => {
    const id = `acao-${i + 1}`;
    caixas.push({ id, type: "acao", position: { x: 0, y: 0 }, data: { kind: "acao", acao } });
    ligar(id);
  });
  return { caixas, ligacoes };
}

/* ───────────────────────── a volta da tela ───────────────────────── */

/**
 * O que a tela pendura nos dados de cada caixa só para desenhá-la. Não é regra:
 * `desenhoDaTela` tira antes de percorrer, validar ou comparar.
 */
export type ExtrasDaTela = { etapa?: string; eventoDaRegra?: string };
export type CaixaNaTela = {
  id: string;
  type?: TipoDeCaixa;
  position: { x: number; y: number };
  data: DadosDaCaixa & ExtrasDaTela;
};

/** Os nós do canvas de volta ao desenho: só a regra — sem o que é de tela nem os problemas da última gravação. */
export function desenhoDaTela(
  nos: readonly CaixaNaTela[],
  ligacoes: readonly LigacaoDoDesenho[],
): Desenho {
  return {
    caixas: nos.map((n) => {
      const { etapa: _etapa, eventoDaRegra: _eventoDaRegra, problemas: _problemas, ...data } = n.data;
      return { id: n.id, type: n.type ?? n.data.kind, position: n.position, data: data as DadosDaCaixa };
    }),
    ligacoes: ligacoes.map((l) => ({ id: l.id, source: l.source, target: l.target })),
  };
}

/* ───────────────────────── o percurso da fila ───────────────────────── */

export type Percurso = {
  gatilho: CaixaDoDesenho | null;
  condicoes: CaixaDoDesenho | null;
  /** As ações na ordem em que rodam. */
  acoes: CaixaDoDesenho[];
  /** Tudo que está na fila, na ordem (inclui condições fora do lugar). */
  fila: CaixaDoDesenho[];
  /** Problemas de FORMA — os de conteúdo vêm do schema, em `validarDesenho`. */
  problemas: ProblemaDoDesenho[];
};

const saidaDe = (d: Desenho, id: string) => d.ligacoes.find((l) => l.source === id);
const caixaDe = (d: Desenho, id: string) => d.caixas.find((c) => c.id === id);

/** Anda pela fila a partir do gatilho e diz o que está fora do formato. */
export function percorrer(desenho: Desenho): Percurso {
  const problemas: ProblemaDoDesenho[] = [];
  const gatilho = desenho.caixas.find((c) => c.data.kind === "gatilho") ?? null;
  if (!gatilho) {
    return { gatilho: null, condicoes: null, acoes: [], fila: [], problemas: [{ caixa: null, mensagem: PROBLEMAS.semGatilho }] };
  }
  for (const c of desenho.caixas) {
    if (desenho.ligacoes.filter((l) => l.target === c.id).length > 1) {
      problemas.push({ caixa: c.id, mensagem: PROBLEMAS.duasEntradas });
    }
  }
  const vistas = new Set([gatilho.id]);
  const fila: CaixaDoDesenho[] = [gatilho];
  const acoes: CaixaDoDesenho[] = [];
  let condicoes: CaixaDoDesenho | null = null;
  let ligacao = saidaDe(desenho, gatilho.id);
  let proxima = ligacao ? caixaDe(desenho, ligacao.target) : undefined;
  if (proxima?.data.kind === "condicoes") {
    condicoes = proxima;
    vistas.add(proxima.id);
    fila.push(proxima);
    ligacao = saidaDe(desenho, proxima.id);
    proxima = ligacao ? caixaDe(desenho, ligacao.target) : undefined;
  }
  while (proxima) {
    if (vistas.has(proxima.id)) {
      problemas.push({ caixa: proxima.id, mensagem: PROBLEMAS.circulo });
      break;
    }
    vistas.add(proxima.id);
    fila.push(proxima);
    if (proxima.data.kind === "condicoes") problemas.push({ caixa: proxima.id, mensagem: PROBLEMAS.condicoesForaDoLugar });
    else if (proxima.data.kind === "acao") acoes.push(proxima);
    else break;
    ligacao = saidaDe(desenho, proxima.id);
    proxima = ligacao ? caixaDe(desenho, ligacao.target) : undefined;
  }
  for (const c of desenho.caixas) {
    if (!vistas.has(c.id)) problemas.push({ caixa: c.id, mensagem: PROBLEMAS.foraDaAutomacao });
  }
  if (acoes.length === 0) problemas.push({ caixa: (condicoes ?? gatilho).id, mensagem: PROBLEMAS.semAcao });
  if (acoes.length > MAXIMO_DE_ACOES) problemas.push({ caixa: acoes[MAXIMO_DE_ACOES]!.id, mensagem: PROBLEMAS.acoesDemais });
  return { gatilho, condicoes, acoes, fila, problemas };
}

/* ───────────────────────── desenho → corpo da API ───────────────────────── */

/** O corpo que o designer manda — o MESMO do editor de hoje: */
export function corpoDoDesenho(
  entrada: { nome: string; desenho: Desenho; regraGravada: RegraGravada | null },
  percurso: Percurso = percorrer(entrada.desenho),
): CorpoDaRegra {
  const gatilho = percurso.gatilho?.data.kind === "gatilho" ? percurso.gatilho.data : null;
  const evento = gatilho?.evento ?? "";
  const dados = percurso.condicoes?.data.kind === "condicoes" ? percurso.condicoes.data : null;
  const conditions: Conditions =
    dados?.grupoPreservado ??
    (dados?.linhas ?? [])
      .filter((c) => c.field.trim() && (OPERADORES_SEM_VALOR.has(c.op) || c.value.trim()))
      .map((c) => ({
        field: c.field.trim(),
        op: c.op,
        value: OPERADORES_SEM_VALOR.has(c.op) ? "" : c.value.trim(),
      }));
  return {
    name: entrada.nome,
    trigger_event: evento,
    conditions,
    actions: percurso.acoes.map((c) => (c.data as DadosDaAcao).acao),
    trigger_config: gatilho ? triggerConfigDaTela(evento, gatilho.tela, entrada.regraGravada) : {},
  };
}

type Recusa = { path: ReadonlyArray<PropertyKey>; code: string; message: string };

function problemaDaRecusa(recusa: Recusa, percurso: Percurso): ProblemaDoDesenho | null {
  const [raiz, indice, ...resto] = recusa.path;
  const gatilho = percurso.gatilho?.id ?? null;
  if (raiz === "name") return { caixa: null, mensagem: PROBLEMAS.semNome };
  if (raiz === "trigger_event") return { caixa: gatilho, mensagem: PROBLEMAS.semEvento };
  if (raiz === "trigger_config") {
    // As recusas do gatilho são `custom`, escritas em português no schema.
    return { caixa: gatilho, mensagem: recusa.code === "custom" ? recusa.message : PROBLEMAS.gatilhoInvalido };
  }
  if (raiz === "conditions") {
    // A condição do contato (#3814) tem recusa `custom` escrita em português
    // pelo próprio schema ("Escolha “sim” ou “não” nesta condição.") — é a …
    if (recusa.code === "custom") {
      return { caixa: percurso.condicoes?.id ?? gatilho, mensagem: recusa.message };
    }
    return {
      caixa: percurso.condicoes?.id ?? gatilho,
      mensagem: indice === undefined ? PROBLEMAS.condicoesDemais : PROBLEMAS.condicaoGrandeDemais,
    };
  }
  if (raiz === "actions") {
    // Quantidade e laço já saíram do percurso, com a caixa certa marcada.
    if (typeof indice !== "number") return null;
    const caixa = percurso.acoes[indice];
    if (!caixa) return null;
    const acao = (caixa.data as DadosDaAcao).acao;
    if (acao.type === "ai_decide") {
      // O rodízio escondido numa opção da IA tem frase própria (#2041); o resto
      // do passo da IA só se corrige pela API.
      const doRodizio = recusa.message === MENSAGEM_DO_RODIZIO_FORA_DO_LUGAR;
      return { caixa: caixa.id, mensagem: doRodizio ? MENSAGEM_DO_RODIZIO_FORA_DO_LUGAR : PROBLEMAS.passoDaIaInvalido };
    }
    const campo = resto.find((p): p is string => typeof p === "string" && p !== "config");
    if (campo === undefined || campo === "type") return { caixa: caixa.id, mensagem: PROBLEMAS.acaoDesconhecida };
    if (recusa.code === "too_big" && campo !== "tags" && campo !== "vence_em_dias") {
      return { caixa: caixa.id, mensagem: PROBLEMAS.campoGrandeDemais };
    }
    return { caixa: caixa.id, mensagem: PROBLEMA_DO_CAMPO[campo] ?? PROBLEMAS.acaoIncompleta };
  }
  return null;
}

/**
 * Tudo que impede salvar, cada problema na caixa que o causou — e, quando não
 * há nenhum, o corpo já passado pelo schema (é ele que a rota recebe).
 */
export function validarDesenho(entrada: {
  nome: string;
  desenho: Desenho;
  regraGravada: RegraGravada | null;
}):
  | { ok: true; corpo: CreateAutomationRuleInput; problemas: [] }
  | { ok: false; corpo: CorpoDaRegra; problemas: ProblemaDoDesenho[] } {
  const percurso = percorrer(entrada.desenho);
  const corpo = corpoDoDesenho(entrada, percurso);
  const problemas = [...percurso.problemas];
  const evento = corpo.trigger_event;
  const laco = new Set(acoesQueFechamLaco(evento, corpo.actions));
  if (laco.size > 0) {
    for (const caixa of percurso.acoes) {
      if (acoesQueFechamLaco(evento, [(caixa.data as DadosDaAcao).acao]).length > 0) {
        problemas.push({ caixa: caixa.id, mensagem: MENSAGEM_DO_LACO_DE_LEAD });
      }
    }
  }
  const resultado = createAutomationRuleSchema.safeParse(corpo);
  if (!resultado.success) {
    for (const recusa of resultado.error.issues) {
      const problema = problemaDaRecusa(recusa, percurso);
      if (problema) problemas.push(problema);
    }
  }
  const unicos = problemas.filter(
    (p, i) => problemas.findIndex((q) => q.caixa === p.caixa && q.mensagem === p.mensagem) === i,
  );
  if (unicos.length === 0 && resultado.success) return { ok: true, corpo: resultado.data, problemas: [] };
  // O schema pode recusar algo que nenhuma regra acima traduziu: nunca dizer
  // "salvo" sem o schema ter dito sim.
  if (unicos.length === 0) unicos.push({ caixa: null, mensagem: PROBLEMAS.acaoIncompleta });
  return { ok: false, corpo, problemas: unicos };
}

/* ───────────────────────── edição da fila ───────────────────────── */

/** O próximo id livre com o prefixo (`acao-7`), mesma ideia do canvas de follow-up. */
export function proximoId(ids: string[], prefixo: string): string {
  const maior = ids.reduce((m, id) => {
    const n = new RegExp(`^${prefixo}-(\\d+)$`).exec(id)?.[1];
    return n ? Math.max(m, Number(n)) : m;
  }, 0);
  return `${prefixo}-${maior + 1}`;
}

/**
 * Põe a caixa nova na fila logo depois da âncora, já ligada — o gesto do
 * clique na paleta. Sem âncora válida, entra no fim da fila.
 */
export function inserirDepois(desenho: Desenho, ancoraId: string | null, nova: CaixaDoDesenho): Desenho {
  const percurso = percorrer(desenho);
  let ancora: CaixaDoDesenho | null;
  if (nova.data.kind === "condicoes") ancora = percurso.gatilho;
  else {
    const escolhida = ancoraId ? percurso.fila.find((c) => c.id === ancoraId) ?? null : null;
    ancora = escolhida ?? percurso.acoes[percurso.acoes.length - 1] ?? percurso.condicoes ?? percurso.gatilho;
    if (ancora && ancora.data.kind === "gatilho" && percurso.condicoes) ancora = percurso.condicoes;
  }
  const caixas = [...desenho.caixas, nova];
  if (!ancora) return { caixas, ligacoes: desenho.ligacoes };
  const antiga = saidaDe(desenho, ancora.id);
  const ids = desenho.ligacoes.map((l) => l.id);
  const primeira = proximoId(ids, "ligacao");
  const ligacoes = desenho.ligacoes.filter((l) => l !== antiga);
  ligacoes.push({ id: primeira, source: ancora.id, target: nova.id });
  if (antiga) ligacoes.push({ id: proximoId([...ids, primeira], "ligacao"), source: nova.id, target: antiga.target });
  return { caixas, ligacoes };
}

/**
 * Tira a caixa e fecha a fila — como remover um item da lista no editor de
 * hoje: o que vinha antes passa a ligar no que vinha depois. O gatilho não sai.
 */
export function excluirCaixa(desenho: Desenho, id: string): Desenho {
  const caixa = caixaDe(desenho, id);
  if (!caixa || caixa.data.kind === "gatilho") return desenho;
  const entrada = desenho.ligacoes.find((l) => l.target === id);
  const saida = saidaDe(desenho, id);
  const ligacoes = desenho.ligacoes.filter((l) => l.source !== id && l.target !== id);
  if (entrada && saida && entrada.source !== saida.target) {
    ligacoes.push({ id: proximoId(desenho.ligacoes.map((l) => l.id), "ligacao"), source: entrada.source, target: saida.target });
  }
  return { caixas: desenho.caixas.filter((c) => c.id !== id), ligacoes };
}

/** Tira uma ligação. A caixa que ficou solta é apontada na hora de salvar. */
export function excluirLigacao(desenho: Desenho, id: string): Desenho {
  return { caixas: desenho.caixas, ligacoes: desenho.ligacoes.filter((l) => l.id !== id) };
}

export const RECUSAS_DE_LIGACAO = {
  noGatilho: "The trigger doesn't receive connections: it's the start of the automation.",
  condicoesDepoisDoGatilho: "Conditions come right after the trigger: they're checked before any action.",
  circulo: "That connection would close a loop: the actions run once, in order.",
} as const;
export const AVISO_LIGACAO_TROCADA =
  "Each box comes from a single place: this box's previous connection was replaced by the new one.";

function alcanca(desenho: Desenho, de: string, ate: string): boolean {
  const vistas = new Set<string>();
  const fila = [de];
  while (fila.length) {
    const atual = fila.shift()!;
    if (atual === ate) return true;
    if (vistas.has(atual)) continue;
    vistas.add(atual);
    for (const l of desenho.ligacoes) if (l.source === atual) fila.push(l.target);
  }
  return false;
}

/** Liga a saída de uma caixa à entrada de outra, mantendo a fila uma fila: */
export function ligar(
  desenho: Desenho,
  origem: string,
  destino: string,
): { ok: true; desenho: Desenho; aviso: string | null } | { ok: false; recusa: string | null } {
  if (origem === destino) return { ok: false, recusa: null };
  const de = caixaDe(desenho, origem);
  const para = caixaDe(desenho, destino);
  if (!de || !para) return { ok: false, recusa: null };
  if (para.data.kind === "gatilho") return { ok: false, recusa: RECUSAS_DE_LIGACAO.noGatilho };
  if (para.data.kind === "condicoes" && de.data.kind !== "gatilho") {
    return { ok: false, recusa: RECUSAS_DE_LIGACAO.condicoesDepoisDoGatilho };
  }
  if (alcanca(desenho, destino, origem)) return { ok: false, recusa: RECUSAS_DE_LIGACAO.circulo };
  const trocouEntrada = desenho.ligacoes.some((l) => l.target === destino && l.source !== origem);
  const ligacoes = desenho.ligacoes.filter((l) => l.source !== origem && l.target !== destino);
  ligacoes.push({ id: proximoId(desenho.ligacoes.map((l) => l.id), "ligacao"), source: origem, target: destino });
  return { ok: true, desenho: { caixas: desenho.caixas, ligacoes }, aviso: trocouEntrada ? AVISO_LIGACAO_TROCADA : null };
}

/* ───────────────────────── organizar ───────────────────────── */

export const LARGURA_DA_CAIXA = 224;
const ALTURA_ESTIMADA = 88;
const ESPACO_VERTICAL = 56;
const COLUNA_SOLTA = -(LARGURA_DA_CAIXA + 120);

/**
 * Uma coluna: a fila de cima para baixo, na ordem em que roda. O que está fora
 * da fila vai para uma coluna à esquerda, para ninguém confundir com a ordem. …
 */
export function organizar(desenho: Desenho, alturas?: ReadonlyMap<string, number>): Desenho {
  const percurso = percorrer(desenho);
  const altura = (id: string) => alturas?.get(id) ?? ALTURA_ESTIMADA;
  const posicoes = new Map<string, { x: number; y: number }>();
  let y = 0;
  for (const c of percurso.fila) {
    posicoes.set(c.id, { x: 0, y });
    y += altura(c.id) + ESPACO_VERTICAL;
  }
  let ySolta = 0;
  for (const c of desenho.caixas) {
    if (posicoes.has(c.id)) continue;
    posicoes.set(c.id, { x: COLUNA_SOLTA, y: ySolta });
    ySolta += altura(c.id) + ESPACO_VERTICAL;
  }
  return {
    caixas: desenho.caixas.map((c) => ({ ...c, position: posicoes.get(c.id) ?? c.position })),
    ligacoes: desenho.ligacoes,
  };
}
