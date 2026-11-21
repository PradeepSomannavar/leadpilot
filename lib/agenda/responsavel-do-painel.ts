import type { Pessoa } from "@/components/agenda/tipos";

/** QUEM a agenda mostra no painel — e a única condição em que ele pode dizer "Você". */
export function resolverResponsavelDoPainel(entrada: {
  pessoas: Pessoa[];
  donoId: string | null;
  usuarioId: string;
  /** O PROFISSIONAL ISOLADO no filtro da agenda (issue #4186) — `null` = "todos". */
  isoladaId?: string | null;
}): Pessoa {
  const { pessoas, donoId, usuarioId, isoladaId } = entrada;

  const pessoa =
    (isoladaId ? pessoas.find((p) => p.id === isoladaId) : undefined) ??
    pessoas.find((p) => p.id === donoId) ??
    pessoas.find((p) => p.id === usuarioId) ??
    // Nunca "Você": sem lista da equipe, o nome de outra pessoa é desconhecido.
    { id: donoId ?? "", nome: "No name", trilha: 1 };

  return { ...pessoa, nome: pessoa.id === usuarioId ? "You" : pessoa.nome };
}

/** A agenda resolvida é a de quem está logado? */
export function oResponsavelEhQuemEstaLogado(entrada: {
  pessoas: Pessoa[];
  donoId: string | null;
  usuarioId: string;
}): boolean {
  return resolverResponsavelDoPainel(entrada).id === entrada.usuarioId;
}
