import { SITUACOES_DA_TAREFA, type SituacaoDaTarefa, type Tarefa } from "./tipos";

export const COLUNA_SEM_SITUACAO = "sem_situacao" as const;
export type ColunaDoQuadro = SituacaoDaTarefa | typeof COLUNA_SEM_SITUACAO;

export const LIMITE_DO_QUADRO = 200;

const KNOWN = new Set<string>(SITUACOES_DA_TAREFA);

export function colunaDaTarefa(task: Pick<Tarefa, "status">): ColunaDoQuadro {
  const status = task.status as string | null | undefined;
  return status && KNOWN.has(status) ? (status as SituacaoDaTarefa) : COLUNA_SEM_SITUACAO;
}

export interface ColunaDeTarefas<T> {
  coluna: ColunaDoQuadro;
  tarefas: T[];
}

export function colunasDoQuadro<T extends Pick<Tarefa, "status">>(
  tasks: readonly T[],
): Array<ColunaDeTarefas<T>> {
  const byColumn = new Map<ColunaDoQuadro, T[]>();
  for (const column of SITUACOES_DA_TAREFA) byColumn.set(column, []);
  byColumn.set(COLUNA_SEM_SITUACAO, []);

  for (const taskLocal of tasks) {
    byColumn.get(colunaDaTarefa(taskLocal))!.push(taskLocal);
  }

  const columns: Array<ColunaDeTarefas<T>> = SITUACOES_DA_TAREFA.map((columnLocal) => ({
    coluna: columnLocal,
    tarefas: byColumn.get(columnLocal) ?? [],
  }));

  const withoutStatus = byColumn.get(COLUNA_SEM_SITUACAO) ?? [];
  if (withoutStatus.length > 0) columns.push({ coluna: COLUNA_SEM_SITUACAO, tarefas: withoutStatus });

  return columns;
}

export function cargaAtingiuOLimite<T>(
  tasksLocal: readonly T[],
  limit: number = LIMITE_DO_QUADRO,
): boolean {
  return tasksLocal.length >= limit;
}
