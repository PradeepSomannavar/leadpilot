export type AssigneeFilter = "todos" | "eu" | "ninguem" | (string & {});

export function assigneeFromFilter(filter: AssigneeFilter): string | undefined {
  if (filter === "todos") return undefined;
  if (filter === "eu") return "me";
  return filter;
}
