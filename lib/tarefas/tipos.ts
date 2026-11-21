/** TAREFA — o lembrete de trabalho interno com prazo. */

/** Onde o aviso de tarefa leva: quem recebe é sempre o responsável. */
export const HREF_MINHAS_TAREFAS = "/app/tasks?assigned_to=me";

export const PRIORIDADES_DA_TAREFA = ["low", "medium", "high", "urgent"] as const;
export type PrioridadeDaTarefa = (typeof PRIORIDADES_DA_TAREFA)[number];

export const SITUACOES_DA_TAREFA = ["pending", "in_progress", "done", "cancelled"] as const;
export type SituacaoDaTarefa = (typeof SITUACOES_DA_TAREFA)[number];

/**
 * As situações em que a tarefa ainda PEDE AÇÃO — o que `?aberto=true` significa
 * na rota e o que o contador do menu conta.
 */
export const SITUACOES_ABERTAS_DA_TAREFA = ["pending", "in_progress"] as const;

const ABERTAS = new Set<string>(SITUACOES_ABERTAS_DA_TAREFA);

/** A MESMA régua de `SITUACOES_ABERTAS_DA_TAREFA`, para quem tem um status na mão. */
export function tarefaEstaAberta(status: SituacaoDaTarefa): boolean {
  return ABERTAS.has(status);
}

/** O negócio a que a tarefa está presa, como a lista o mostra. */
export interface NegocioDaTarefa {
  id: string;
  title: string;
}

/** A REGRA da tarefa que se repete (#4595) — o que `crm_tasks.recurrence` guarda. */
export interface RegraDeRecorrencia {
  dias: number[];
  hora: number;
  ativa: boolean;
}

/** Uma linha de `crm_tasks`, como a API a devolve. */
export interface Tarefa {
  id: string;
  organization_id: string;
  title: string;
  description: string | null;
  /** ISO-8601 com offset. Nula = sem prazo — ver o cabeçalho da migration 0210. */
  due_date: string | null;
  priority: PrioridadeDaTarefa;
  status: SituacaoDaTarefa;
  lead_id: string | null;
  contact_id: string | null;
  /**
   * A demanda de atendimento que originou o combinado (#2818). Nula = tarefa
   * avulsa ou presa só a negócio/contato.
   */
  demanda_id: string | null;
  assigned_to: string | null;
  created_by: string | null;
  /**
   * A regra da SÉRIE (#4595). Nula = tarefa avulsa ou ocorrência já gerada —
   * quem repete é a linha que carrega a regra, não cada ocorrência.
   */
  recurrence: RegraDeRecorrencia | null;
  created_at: string;
  updated_at: string;
  /**
   * Derivado (não é coluna): o negócio de `lead_id`, embutido pela rota para a
   * lista de Tarefas dizer DE QUEM é a tarefa sem uma consulta por linha.
   */
  lead?: NegocioDaTarefa | null;
}

export interface NovaTarefa {
  title: string;
  description?: string | null;
  due_date?: string | null;
  priority?: PrioridadeDaTarefa;
  status?: SituacaoDaTarefa;
  lead_id?: string | null;
  contact_id?: string | null;
  /** A demanda do atendimento a que a tarefa fica presa (#2818). */
  demanda_id?: string | null;
  assigned_to?: string | null;
  /**
   * A regra da série (#4595). Presente = a tarefa criada é a SÉRIE e passa a
   * gerar ocorrências; `null` (ou ausente) = tarefa avulsa, como hoje.
   */
  recurrence?: RegraDeRecorrencia | null;
}

export type EdicaoDaTarefa = Partial<NovaTarefa>;

/** Encerrada de qualquer das duas formas: feita ou desistida. */
export function estaEncerrada(tarefa: Pick<Tarefa, "status">): boolean {
  return tarefa.status === "done" || tarefa.status === "cancelled";
}

/**
 * O que a caixa da lista deve gravar quando alguém pede para concluir ou
 * reabrir (#2549).
 */
export function proximoEstadoAoAlternar(atual: SituacaoDaTarefa): SituacaoDaTarefa {
  return estaEncerrada({ status: atual }) ? "pending" : "done";
}

/** Atrasada = tem prazo, o prazo passou, e ninguém a encerrou. */
export function estaAtrasada(
  tarefa: Pick<Tarefa, "due_date" | "status">,
  agora: Date = new Date(),
): boolean {
  if (!tarefa.due_date) return false;
  if (estaEncerrada(tarefa)) return false;
  return new Date(tarefa.due_date).getTime() < agora.getTime();
}

export type UrgenciaDoPrazo = "normal" | "atencao_48h" | "vence_hoje" | "atrasada";

export interface ConfiguracaoDiasTrabalho {
  /**
   * Dias da semana em que a empresa trabalha (0=Domingo, 1=Segunda, ..., 6=Sábado).
   * Padrão: [1, 2, 3, 4, 5] (Segunda a Sexta).
   */
  diasUteis?: readonly number[];
}

export const DIAS_UTEIS_PADRAO: readonly number[] = [1, 2, 3, 4, 5];

/**
 * Calcula a diferença em horas úteis entre dois instantes,
 * desconsiderando dias não úteis (ex: sábados e domingos quando não trabalhados).
 */
export function calcularHorasUteisEntre(
  inicio: Date,
  fim: Date,
  diasUteis: readonly number[] = DIAS_UTEIS_PADRAO,
): number {
  if (fim.getTime() <= inicio.getTime()) {
    return (fim.getTime() - inicio.getTime()) / (1000 * 60 * 60);
  }

  // Acima de 14 dias corridos, garantidamente há mais de 48h úteis
  const diffBrutaHoras = (fim.getTime() - inicio.getTime()) / (1000 * 60 * 60);
  if (diffBrutaHoras > 14 * 24) {
    return diffBrutaHoras;
  }

  const setDias = new Set(diasUteis);
  const msPorHora = 1000 * 60 * 60;
  let totalHoras = 0;

  let cursor = new Date(inicio.getTime());
  while (cursor.getTime() < fim.getTime()) {
    const proximaHora = new Date(cursor.getTime() + msPorHora);
    const limiteHora = proximaHora.getTime() > fim.getTime() ? fim : proximaHora;
    const duracaoHoras = (limiteHora.getTime() - cursor.getTime()) / msPorHora;

    if (setDias.has(cursor.getDay())) {
      totalHoras += duracaoHoras;
    }

    cursor = limiteHora;
  }

  return totalHoras;
}

/**
 * Classifica a urgência do prazo de uma tarefa com base nas horas úteis restantes:
 * - "atrasada":
 */
export function calcularUrgenciaDoPrazo(
  tarefa: Pick<Tarefa, "due_date" | "status">,
  agora: Date = new Date(),
  config?: ConfiguracaoDiasTrabalho,
): UrgenciaDoPrazo {
  if (!tarefa.due_date || estaEncerrada(tarefa)) return "normal";

  const prazo = new Date(tarefa.due_date);
  if (prazo.getTime() < agora.getTime()) {
    return "atrasada";
  }

  const dias = config?.diasUteis ?? DIAS_UTEIS_PADRAO;
  const horasRestantes = calcularHorasUteisEntre(agora, prazo, dias);

  if (horasRestantes <= 24) return "vence_hoje";
  if (horasRestantes <= 48) return "atencao_48h";
  return "normal";
}

/** O que o selo do card conta: o que ainda pede ação, e quanto disso já venceu. */
export interface ResumoDasTarefas {
  abertas: number;
  atrasadas: number;
}

/** Conta as tarefas que ainda pedem ação e as que já passaram do prazo. */
export function resumoDasTarefas(
  tarefas: readonly Pick<Tarefa, "due_date" | "status">[],
  agora: Date = new Date(),
): ResumoDasTarefas {
  let abertas = 0;
  let atrasadas = 0;
  for (const tarefa of tarefas) {
    if (estaEncerrada(tarefa)) continue;
    abertas += 1;
    if (estaAtrasada(tarefa, agora)) atrasadas += 1;
  }
  return { abertas, atrasadas };
}

/** As faixas da lista, na ordem em que a tela as mostra. */
export const FAIXAS_DE_PRAZO = [
  "atrasada",
  "hoje",
  "esta_semana",
  "mais_tarde",
  "sem_prazo",
  "encerrada",
] as const;
export type FaixaDePrazo = (typeof FAIXAS_DE_PRAZO)[number];

const UM_DIA_MS = 86_400_000;

export function faixaDePrazo(
  tarefa: Pick<Tarefa, "due_date" | "status">,
  agora: Date = new Date(),
): FaixaDePrazo {
  if (estaEncerrada(tarefa)) return "encerrada";
  if (!tarefa.due_date) return "sem_prazo";

  const inicioDeHoje = new Date(agora.getFullYear(), agora.getMonth(), agora.getDate()).getTime();
  const inicioDeAmanha = inicioDeHoje + UM_DIA_MS;
  const fimDaSemana = inicioDeHoje + 7 * UM_DIA_MS;
  const prazo = new Date(tarefa.due_date).getTime();

  if (prazo < inicioDeHoje) return "atrasada";
  if (prazo < inicioDeAmanha) return "hoje";
  if (prazo < fimDaSemana) return "esta_semana";
  return "mais_tarde";
}

/**
 * Agrupa para a lista, preservando a ordem de `FAIXAS_DE_PRAZO` e devolvendo
 * só as faixas que têm alguma linha — cabeçalho de grupo vazio é ruído.
 */
export function agrupaPorPrazo<T extends Pick<Tarefa, "due_date" | "status">>(
  tarefas: readonly T[],
  agora: Date = new Date(),
): Array<{ faixa: FaixaDePrazo; tarefas: T[] }> {
  const porFaixa = new Map<FaixaDePrazo, T[]>();
  for (const tarefa of tarefas) {
    const faixa = faixaDePrazo(tarefa, agora);
    const atual = porFaixa.get(faixa);
    if (atual) atual.push(tarefa);
    else porFaixa.set(faixa, [tarefa]);
  }
  return FAIXAS_DE_PRAZO.flatMap((faixa) => {
    const linhas = porFaixa.get(faixa);
    return linhas?.length ? [{ faixa, tarefas: linhas }] : [];
  });
}

/**
 * `YYYY-MM-DD` do prazo no fuso de quem olha, para casar com a célula do
 * calendário.
 */
export function diaLocalDoPrazo(iso: string): string {
  const d = new Date(iso);
  const mes = String(d.getMonth() + 1).padStart(2, "0");
  const dia = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${mes}-${dia}`;
}
