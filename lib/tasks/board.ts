import { TASK_STATUSES, type TaskStatus, type Task } from "./types";

export const NO_STATUS_COLUMN = "sem_situacao" as const;
export type BoardColumn = TaskStatus | typeof NO_STATUS_COLUMN;

export const BOARD_LIMIT = 200;

const KNOWN = new Set<string>(TASK_STATUSES);

export function taskColumn(task: Pick<Task, "status">): BoardColumn {
  const status = task.status as string | null | undefined;
  return status && KNOWN.has(status) ? (status as TaskStatus) : NO_STATUS_COLUMN;
}

export interface TaskColumn<T> {
  coluna: BoardColumn;
  tarefas: T[];
}

export function boardColumns<T extends Pick<Task, "status">>(
  tasks: readonly T[],
): Array<TaskColumn<T>> {
  const byColumn = new Map<BoardColumn, T[]>();
  for (const column of TASK_STATUSES) byColumn.set(column, []);
  byColumn.set(NO_STATUS_COLUMN, []);

  for (const taskLocal of tasks) {
    byColumn.get(taskColumn(taskLocal))!.push(taskLocal);
  }

  const columns: Array<TaskColumn<T>> = TASK_STATUSES.map((columnLocal) => ({
    coluna: columnLocal,
    tarefas: byColumn.get(columnLocal) ?? [],
  }));

  const withoutStatus = byColumn.get(NO_STATUS_COLUMN) ?? [];
  if (withoutStatus.length > 0) columns.push({ coluna: NO_STATUS_COLUMN, tarefas: withoutStatus });

  return columns;
}

export function hasWorkloadReachedLimit<T>(
  tasksLocal: readonly T[],
  limit: number = BOARD_LIMIT,
): boolean {
  return tasksLocal.length >= limit;
}
