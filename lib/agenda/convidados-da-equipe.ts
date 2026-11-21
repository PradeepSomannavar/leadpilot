import { ehUuid } from "@/lib/inbox/rascunho-sugerido";

/** CONVIDADOS DA EQUIPE — as réguas que não dependem de banco (#4006). */
export const MAXIMO_DE_CONVIDADOS_DA_EQUIPE = 20;

/** A lista canônica: só UUID, sem repetidos, com teto. */
export function normalizarConvidadosDaEquipe(
  ids: readonly string[] | null | undefined,
): string[] {
  const vistos = new Set<string>();
  const saida: string[] = [];
  for (const bruto of ids ?? []) {
    const id = typeof bruto === "string" ? bruto.trim().toLowerCase() : "";
    if (!ehUuid(id) || vistos.has(id)) continue;
    vistos.add(id);
    saida.push(id);
    if (saida.length >= MAXIMO_DE_CONVIDADOS_DA_EQUIPE) break;
  }
  return saida;
}

/** Separa o que pode virar convite do que não pode. */
export function separarConvidadosDaEquipe(
  ids: readonly string[] | null | undefined,
  membrosDaOrganizacao: ReadonlySet<string>,
): { aceitos: string[]; recusados: string[] } {
  const aceitos: string[] = [];
  const recusados: string[] = [];
  for (const id of normalizarConvidadosDaEquipe(ids)) {
    if (membrosDaOrganizacao.has(id)) aceitos.push(id);
    else recusados.push(id);
  }
  return { aceitos, recusados };
}

/** A lista que VAI no corpo do PATCH: `undefined` quando não houve edição. */
export function equipeParaSalvar(
  anteriores: readonly string[] | null | undefined,
  escolhidos: readonly string[] | null | undefined,
  pessoasDaOrganizacao?: readonly string[],
): string[] | undefined {
  const antes = normalizarConvidadosDaEquipe(anteriores);
  const depois = normalizarConvidadosDaEquipe(escolhidos);
  if (antes.length === depois.length) {
    const conjunto = new Set(antes);
    if (depois.every((id) => conjunto.has(id))) return undefined;
  }
  if (!pessoasDaOrganizacao || pessoasDaOrganizacao.length === 0) return depois;
  const presentes = new Set(pessoasDaOrganizacao);
  return depois.filter((id) => presentes.has(id));
}

/** A agenda de uma pessoa é o que ela atende E aquilo a que foi chamada: */
export function estaNaAgendaDe(
  compromisso: { responsavelId?: string | null; convidadosDaEquipe?: string[] },
  pessoaId: string,
): boolean {
  return (
    compromisso.responsavelId === pessoaId ||
    (compromisso.convidadosDaEquipe ?? []).includes(pessoaId)
  );
}
