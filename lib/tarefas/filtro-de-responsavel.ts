export type FiltroDeResponsavel = "todos" | "eu" | "ninguem" | (string & {});

export function responsavelDoFiltro(filter: FiltroDeResponsavel): string | undefined {
  if (filter === "todos") return undefined;
  if (filter === "eu") return "me";
  return filter;
}
