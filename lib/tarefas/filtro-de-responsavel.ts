/** De quem são as tarefas da lista da tela de Tarefas. */
export type FiltroDeResponsavel = "todos" | "eu" | "ninguem" | (string & {});

/** O que vai para `GET /api/v1/tasks?assigned_to=`: `me`, o id de quem, `ninguem`, ou nada (todos). */
export function responsavelDoFiltro(filtro: FiltroDeResponsavel): string | undefined {
  if (filtro === "todos") return undefined;
  if (filtro === "eu") return "me";
  return filtro;
}
