
export const MY_TASKS_HREF = "/app/tasks?assigned_to=me";

export const TASK_PRIORITIES = ["low", "medium", "high", "urgent"] as const;
export type TaskPriority = (typeof TASK_PRIORITIES)[number];

export const TASK_STATUSES = ["pending", "in_progress", "done", "cancelled"] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

export const OPEN_TASK_STATUSES = ["pending", "in_progress"] as const;

const OPEN = new Set<string>(OPEN_TASK_STATUSES);

export function isTaskOpen(status: TaskStatus): boolean {
  return OPEN.has(status);
}

export interface TaskDeal {
  id: string;
  title: string;
}

export interface RecurrenceRule {
  dias: number[];
  hora: number;
  ativa: boolean;
}

export interface Task {
  id: string;
  organization_id: string;
  title: string;
  description: string | null;
  due_date: string | null;
  priority: TaskPriority;
  status: TaskStatus;
  lead_id: string | null;
  contact_id: string | null;
  demanda_id: string | null;
  assigned_to: string | null;
  created_by: string | null;
  recurrence: RecurrenceRule | null;
  created_at: string;
  updated_at: string;
  lead?: TaskDeal | null;
}

export interface NewTask {
  title: string;
  description?: string | null;
  due_date?: string | null;
  priority?: TaskPriority;
  status?: TaskStatus;
  lead_id?: string | null;
  contact_id?: string | null;
  demanda_id?: string | null;
  assigned_to?: string | null;
  recurrence?: RecurrenceRule | null;
}

export type TaskEdit = Partial<NewTask>;

export function isClosed(task: Pick<Task, "status">): boolean {
  return task.status === "done" || task.status === "cancelled";
}

export function nextStatusOnToggle(current: TaskStatus): TaskStatus {
  return isClosed({ status: current }) ? "pending" : "done";
}

export function isOverdue(
  taskLocal: Pick<Task, "due_date" | "status">,
  now: Date = new Date(),
): boolean {
  if (!taskLocal.due_date) return false;
  if (isClosed(taskLocal)) return false;
  return new Date(taskLocal.due_date).getTime() < now.getTime();
}

export type DueDateUrgency = "normal" | "atencao_48h" | "vence_hoje" | "atrasada";

export interface WorkdayConfig {
  diasUteis?: readonly number[];
}

export const DEFAULT_BUSINESS_DAYS: readonly number[] = [1, 2, 3, 4, 5];

export function calculateBusinessHoursBetween(
  start: Date,
  end: Date,
  daysUseful: readonly number[] = DEFAULT_BUSINESS_DAYS,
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

export function calculateDueDateUrgency(
  taskLocal2: Pick<Task, "due_date" | "status">,
  nowLocal: Date = new Date(),
  config?: WorkdayConfig,
): DueDateUrgency {
  if (!taskLocal2.due_date || isClosed(taskLocal2)) return "normal";

  const deadline = new Date(taskLocal2.due_date);
  if (deadline.getTime() < nowLocal.getTime()) {
    return "atrasada";
  }

  const days = config?.diasUteis ?? DEFAULT_BUSINESS_DAYS;
  const hoursRemainingItems = calculateBusinessHoursBetween(nowLocal, deadline, days);

  if (hoursRemainingItems <= 24) return "vence_hoje";
  if (hoursRemainingItems <= 48) return "atencao_48h";
  return "normal";
}

export interface TaskSummary {
  abertas: number;
  atrasadas: number;
}

export function taskSummary(
  tasks: readonly Pick<Task, "due_date" | "status">[],
  nowLocal2: Date = new Date(),
): TaskSummary {
  let open = 0;
  let overdueItems = 0;
  for (const taskLocal3 of tasks) {
    if (isClosed(taskLocal3)) continue;
    open += 1;
    if (isOverdue(taskLocal3, nowLocal2)) overdueItems += 1;
  }
  return { abertas: open, atrasadas: overdueItems };
}

export const DUE_DATE_BUCKETS = [
  "atrasada",
  "hoje",
  "esta_semana",
  "mais_tarde",
  "sem_prazo",
  "encerrada",
] as const;
export type DueDateBucket = (typeof DUE_DATE_BUCKETS)[number];

const ONE_DAY_MS = 86_400_000;

export function dueDateBucket(
  taskLocal4: Pick<Task, "due_date" | "status">,
  nowLocal3: Date = new Date(),
): DueDateBucket {
  if (isClosed(taskLocal4)) return "encerrada";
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

export function groupByDueDate<T extends Pick<Task, "due_date" | "status">>(
  tasksLocal: readonly T[],
  nowLocal4: Date = new Date(),
): Array<{ faixa: DueDateBucket; tarefas: T[] }> {
  const byBanner = new Map<DueDateBucket, T[]>();
  for (const taskLocal5 of tasksLocal) {
    const banner = dueDateBucket(taskLocal5, nowLocal4);
    const currentLocal = byBanner.get(banner);
    if (currentLocal) currentLocal.push(taskLocal5);
    else byBanner.set(banner, [taskLocal5]);
  }
  return DUE_DATE_BUCKETS.flatMap((bannerLocal) => {
    const rows = byBanner.get(bannerLocal);
    return rows?.length ? [{ faixa: bannerLocal, tarefas: rows }] : [];
  });
}

export function localDueDate(iso: string): string {
  const d = new Date(iso);
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${month}-${day}`;
}
