import type { Person } from "@/components/calendar/types";

export function resolveDashboardOwner(entry: {
  pessoas: Person[];
  donoId: string | null;
  usuarioId: string;
  isoladaId?: string | null;
}): Person {
  const { pessoas: people, donoId: ownerId, usuarioId: userId, isoladaId: isolatedId } = entry;

  const person =
    (isolatedId ? people.find((p) => p.id === isolatedId) : undefined) ??
    people.find((p) => p.id === ownerId) ??
    people.find((p) => p.id === userId) ??
    { id: ownerId ?? "", nome: "No name", trilha: 1 };

  return { ...person, nome: person.id === userId ? "You" : person.nome };
}

export function isOwnerCurrentUser(entry: {
  pessoas: Person[];
  donoId: string | null;
  usuarioId: string;
}): boolean {
  return resolveDashboardOwner(entry).id === entry.usuarioId;
}
