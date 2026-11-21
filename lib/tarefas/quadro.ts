/** O QUADRO DE TAREFAS — as colunas são as SITUAÇÕES, e nada some. */
import { SITUACOES_DA_TAREFA, type SituacaoDaTarefa, type Tarefa } from "./tipos";

/** A coluna de tudo o que não é uma situação conhecida. Não é valor de banco. */
export const COLUNA_SEM_SITUACAO = "sem_situacao" as const;
export type ColunaDoQuadro = SituacaoDaTarefa | typeof COLUNA_SEM_SITUACAO;

/** O teto de carga do quadro — o mesmo número que a tela manda em `?limite=`. */
export const LIMITE_DO_QUADRO = 200;

const CONHECIDAS = new Set<string>(SITUACOES_DA_TAREFA);

/** Em que coluna a tarefa cai. Desconhecido ou nulo vai para "Sem situação". */
export function colunaDaTarefa(tarefa: Pick<Tarefa, "status">): ColunaDoQuadro {
  const status = tarefa.status as string | null | undefined;
  return status && CONHECIDAS.has(status) ? (status as SituacaoDaTarefa) : COLUNA_SEM_SITUACAO;
}

export interface ColunaDeTarefas<T> {
  coluna: ColunaDoQuadro;
  tarefas: T[];
}

/**
 * Agrupa para o quadro preservando a ordem em que as tarefas chegaram (a rota
 * já entrega por prazo).
 */
export function colunasDoQuadro<T extends Pick<Tarefa, "status">>(
  tarefas: readonly T[],
): Array<ColunaDeTarefas<T>> {
  const porColuna = new Map<ColunaDoQuadro, T[]>();
  for (const coluna of SITUACOES_DA_TAREFA) porColuna.set(coluna, []);
  porColuna.set(COLUNA_SEM_SITUACAO, []);

  for (const tarefa of tarefas) {
    porColuna.get(colunaDaTarefa(tarefa))!.push(tarefa);
  }

  const colunas: Array<ColunaDeTarefas<T>> = SITUACOES_DA_TAREFA.map((coluna) => ({
    coluna,
    tarefas: porColuna.get(coluna) ?? [],
  }));

  const semSituacao = porColuna.get(COLUNA_SEM_SITUACAO) ?? [];
  if (semSituacao.length > 0) colunas.push({ coluna: COLUNA_SEM_SITUACAO, tarefas: semSituacao });

  return colunas;
}

/** A carga veio no teto? Então pode haver mais tarefa do que a tela mostra. */
export function cargaAtingiuOLimite<T>(
  tarefas: readonly T[],
  limite: number = LIMITE_DO_QUADRO,
): boolean {
  return tarefas.length >= limite;
}
