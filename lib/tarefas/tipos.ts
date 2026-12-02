
export const HREF_MINHAS_TAREFAS = "/app/tasks?assigned_to=me";

export const PRIORIDADES_DA_TAREFA = ["low", "medium", "high", "urgent"] as const;
export type PrioridadeDaTarefa = (typeof PRIORIDADES_DA_TAREFA)[number];

export const SITUACOES_DA_TAREFA = ["pending", "in_progress", "done", "cancelled"] as const;
export type SituacaoDaTarefa = (typeof SITUACOES_DA_TAREFA)[number];

export const SITUACOES_ABERTAS_DA_TAREFA = ["pending", "in_progress"] as const;

const OPEN = new Set<string>(SITUACOES_ABERTAS_DA_TAREFA);

export function tarefaEstaAberta(status: SituacaoDaTarefa): boolean {
  return OPEN.has(status);
}

export interface NegocioDaTarefa {
  id: string;
  title: string;
}

export interface RegraDeRecorrencia {
  dias: number[];
  hora: number;
  ativa: boolean;
}

export interface Tarefa {
  id: string;
  organization_id: string;
  title: string;
  description: string | null;
  due_date: string | null;
  priority: PrioridadeDaTarefa;
  status: SituacaoDaTarefa;
  lead_id: string | null;
  contact_id: string | null;
  demanda_id: string | null;
  assigned_to: string | null;
  created_by: string | null;
  recurrence: RegraDeRecorrencia | null;
  created_at: string;
  updated_at: string;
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
  demanda_id?: string | null;
  assigned_to?: string | null;
  recurrence?: RegraDeRecorrencia | null;
}

export type EdicaoDaTarefa = Partial<NovaTarefa>;

export function estaEncerrada(task: Pick<Tarefa, "status">): boolean {
  return task.status === "done" || task.status === "cancelled";
}

export function proximoEstadoAoAlternar(current: SituacaoDaTarefa): SituacaoDaTarefa {
  return estaEncerrada({ status: current }) ? "pending" : "done";
}

export function estaAtrasada(
  taskLocal: Pick<Tarefa, "due_date" | "status">,
  now: Date = new Date(),
): boolean {
  if (!taskLocal.due_date) return false;
  if (estaEncerrada(taskLocal)) return false;
  return new Date(taskLocal.due_date).getTime() < now.getTime();
}

export type UrgenciaDoPrazo = "normal" | "atencao_48h" | "vence_hoje" | "atrasada";

export interface ConfiguracaoDiasTrabalho {
  diasUteis?: readonly number[];
}

export const DIAS_UTEIS_PADRAO: readonly number[] = [1, 2, 3, 4, 5];

export function calcularHorasUteisEntre(
  start: Date,
  end: Date,
  daysUseful: readonly number[] = DIAS_UTEIS_PADRAO,
): number {
  if (end.getTime() <= start.getTime()) {
    return (end.getTime() - start.getTime()) / (1000 * 60 * 60);
  }

  const diffRawHours = (end.getTime() - start.getTime()) / (1000 * 60 * 60);
  if (diffRawHours > 14 * 24) {
    return diffRawHours;
  }

  const setDays = new Set(daysUseful);
  const msByTime = 1000 * 60 * 60;
  let totalHours = 0;

  let cursor = new Date(start.getTime());
  while (cursor.getTime() < end.getTime()) {
    const nextTime = new Date(cursor.getTime() + msByTime);
    const limitTime = nextTime.getTime() > end.getTime() ? end : nextTime;
    const durationHours = (limitTime.getTime() - cursor.getTime()) / msByTime;

    if (setDays.has(cursor.getDay())) {
      totalHours += durationHours;
    }

    cursor = limitTime;
  }

  return totalHours;
}

export function calcularUrgenciaDoPrazo(
  taskLocal2: Pick<Tarefa, "due_date" | "status">,
  nowLocal: Date = new Date(),
  config?: ConfiguracaoDiasTrabalho,
): UrgenciaDoPrazo {
  if (!taskLocal2.due_date || estaEncerrada(taskLocal2)) return "normal";

  const deadline = new Date(taskLocal2.due_date);
  if (deadline.getTime() < nowLocal.getTime()) {
    return "atrasada";
  }

  const days = config?.diasUteis ?? DIAS_UTEIS_PADRAO;
  const hoursRemainingItems = calcularHorasUteisEntre(nowLocal, deadline, days);

  if (hoursRemainingItems <= 24) return "vence_hoje";
  if (hoursRemainingItems <= 48) return "atencao_48h";
  return "normal";
}

export interface ResumoDasTarefas {
  abertas: number;
  atrasadas: number;
}

export function resumoDasTarefas(
  tasks: readonly Pick<Tarefa, "due_date" | "status">[],
  nowLocal2: Date = new Date(),
): ResumoDasTarefas {
  let open = 0;
  let overdueItems = 0;
  for (const taskLocal3 of tasks) {
    if (estaEncerrada(taskLocal3)) continue;
    open += 1;
    if (estaAtrasada(taskLocal3, nowLocal2)) overdueItems += 1;
  }
  return { abertas: open, atrasadas: overdueItems };
}

export const FAIXAS_DE_PRAZO = [
  "atrasada",
  "hoje",
  "esta_semana",
  "mais_tarde",
  "sem_prazo",
  "encerrada",
] as const;
export type FaixaDePrazo = (typeof FAIXAS_DE_PRAZO)[number];

const ONE_DAY_MS = 86_400_000;

export function faixaDePrazo(
  taskLocal4: Pick<Tarefa, "due_date" | "status">,
  nowLocal3: Date = new Date(),
): FaixaDePrazo {
  if (estaEncerrada(taskLocal4)) return "encerrada";
  if (!taskLocal4.due_date) return "sem_prazo";

  const startOfToday = new Date(nowLocal3.getFullYear(), nowLocal3.getMonth(), nowLocal3.getDate()).getTime();
  const startOfTomorrow = startOfToday + ONE_DAY_MS;
  const endOfWeek = startOfToday + 7 * ONE_DAY_MS;
  const deadlineLocal = new Date(taskLocal4.due_date).getTime();

  if (deadlineLocal < startOfToday) return "atrasada";
  if (deadlineLocal < startOfTomorrow) return "hoje";
  if (deadlineLocal < endOfWeek) return "esta_semana";
  return "mais_tarde";
}

export function agrupaPorPrazo<T extends Pick<Tarefa, "due_date" | "status">>(
  tasksLocal: readonly T[],
  nowLocal4: Date = new Date(),
): Array<{ faixa: FaixaDePrazo; tarefas: T[] }> {
  const byBanner = new Map<FaixaDePrazo, T[]>();
  for (const taskLocal5 of tasksLocal) {
    const banner = faixaDePrazo(taskLocal5, nowLocal4);
    const currentLocal = byBanner.get(banner);
    if (currentLocal) currentLocal.push(taskLocal5);
    else byBanner.set(banner, [taskLocal5]);
  }
  return FAIXAS_DE_PRAZO.flatMap((bannerLocal) => {
    const rows = byBanner.get(bannerLocal);
    return rows?.length ? [{ faixa: bannerLocal, tarefas: rows }] : [];
  });
}

export function diaLocalDoPrazo(iso: string): string {
  const d = new Date(iso);
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${month}-${day}`;
}
