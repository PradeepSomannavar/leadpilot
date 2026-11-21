/**
 * OS GRUPOS DE RESPOSTAS RÁPIDAS (#3245) — a régua que a tela e o Inbox
 * compartilham.
 */

/** O grupo como a tela o lê — o subconjunto que `GET /message-template-groups` devolve. */
export interface GrupoDeRespostas {
  id: string;
  name: string;
  /** Posição na exibição (`ordem` da 0808). Ausente em fixture antiga = 0. */
  ordem?: number;
}

/** O mínimo da resposta rápida que o agrupamento precisa conhecer. */
export interface RespostaAgrupavel {
  id: string;
  /** `null`/ausente = sem grupo. Linha anterior à 0808 chega assim. */
  grupo_id?: string | null;
}

/** Uma seção da tela: o grupo (ou `null` para "sem grupo") e as respostas dele. */
export interface SecaoDeRespostas<T> {
  grupo: GrupoDeRespostas | null;
  respostas: T[];
}

/**
 * A lista em SEÇÕES, ou `null` quando não há grupo nenhum — e `null` significa
 * "desenhe a lista plana de hoje".
 */
export function secoesDeRespostas<T extends RespostaAgrupavel>(
  respostas: readonly T[],
  grupos: readonly GrupoDeRespostas[] | null | undefined,
): SecaoDeRespostas<T>[] | null {
  // Sem grupo cadastrado não há o que agrupar. É o caminho de quem nunca usou o
  // recurso, e ele não pode produzir um DOM diferente do de antes.
  if (!grupos || grupos.length === 0) return null;

  const ordenados = [...grupos].sort(
    (a, b) => (a.ordem ?? 0) - (b.ordem ?? 0) || a.name.localeCompare(b.name),
  );
  const porGrupo = new Map<string, T[]>();
  const semGrupo: T[] = [];
  const conhecidos = new Set(ordenados.map((grupo) => grupo.id));

  for (const resposta of respostas) {
    const chave = resposta.grupo_id ?? null;
    if (chave !== null && conhecidos.has(chave)) {
      const atual = porGrupo.get(chave);
      if (atual) atual.push(resposta);
      else porGrupo.set(chave, [resposta]);
    } else {
      // Sem grupo, ou apontando para um grupo que a lista não conhece.
      semGrupo.push(resposta);
    }
  }

  const secoes: SecaoDeRespostas<T>[] = ordenados.map((grupo) => ({
    grupo,
    respostas: porGrupo.get(grupo.id) ?? [],
  }));
  // A seção "sem grupo" fica no fim e só existe quando tem resposta: um
  // cabeçalho "Sem grupo" vazio não diz nada a ninguém.
  if (semGrupo.length > 0) secoes.push({ grupo: null, respostas: semGrupo });
  return secoes;
}

/**
 * O grupo de UMA resposta, para o slash-menu do Inbox mostrar o nome ao lado do
 * título (#3245) — quem procura "prazo" acha a resposta mesmo sem lembrar do …
 */
export function grupoDaResposta(
  resposta: RespostaAgrupavel,
  grupos: readonly GrupoDeRespostas[] | null | undefined,
): GrupoDeRespostas | null {
  if (!resposta.grupo_id || !grupos?.length) return null;
  return grupos.find((grupo) => grupo.id === resposta.grupo_id) ?? null;
}
