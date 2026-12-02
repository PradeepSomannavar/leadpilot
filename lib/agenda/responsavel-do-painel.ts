import type { Pessoa } from "@/components/agenda/tipos";

export function resolverResponsavelDoPainel(entry: {
  pessoas: Pessoa[];
  donoId: string | null;
  usuarioId: string;
  isoladaId?: string | null;
}): Pessoa {
  const { pessoas: people, donoId: ownerId, usuarioId: userId, isoladaId: isolatedId } = entry;

  const person =
    (isolatedId ? people.find((p) => p.id === isolatedId) : undefined) ??
    people.find((p) => p.id === ownerId) ??
    people.find((p) => p.id === userId) ??
    { id: ownerId ?? "", nome: "No name", trilha: 1 };

  return { ...person, nome: person.id === userId ? "You" : person.nome };
}

export function oResponsavelEhQuemEstaLogado(entry: {
  pessoas: Pessoa[];
  donoId: string | null;
  usuarioId: string;
}): boolean {
  return resolverResponsavelDoPainel(entry).id === entry.usuarioId;
}
