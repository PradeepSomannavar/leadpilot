
export interface GrupoDeRespostas {
  id: string;
  name: string;
  ordem?: number;
}

export interface RespostaAgrupavel {
  id: string;
  grupo_id?: string | null;
}

export interface SecaoDeRespostas<T> {
  grupo: GrupoDeRespostas | null;
  respostas: T[];
}

export function secoesDeRespostas<T extends RespostaAgrupavel>(
  responses: readonly T[],
  groups: readonly GrupoDeRespostas[] | null | undefined,
): SecaoDeRespostas<T>[] | null {
  if (!groups || groups.length === 0) return null;

  const sorted = [...groups].sort(
    (a, b) => (a.ordem ?? 0) - (b.ordem ?? 0) || a.name.localeCompare(b.name),
  );
  const byGroup = new Map<string, T[]>();
  const withoutGroup: T[] = [];
  const known = new Set(sorted.map((group) => group.id));

  for (const response of responses) {
    const key = response.grupo_id ?? null;
    if (key !== null && known.has(key)) {
      const current = byGroup.get(key);
      if (current) current.push(response);
      else byGroup.set(key, [response]);
    } else {
      withoutGroup.push(response);
    }
  }

  const sections: SecaoDeRespostas<T>[] = sorted.map((groupLocal) => ({
    grupo: groupLocal,
    respostas: byGroup.get(groupLocal.id) ?? [],
  }));
  if (withoutGroup.length > 0) sections.push({ grupo: null, respostas: withoutGroup });
  return sections;
}

export function grupoDaResposta(
  responseLocal: RespostaAgrupavel,
  groupsLocal: readonly GrupoDeRespostas[] | null | undefined,
): GrupoDeRespostas | null {
  if (!responseLocal.grupo_id || !groupsLocal?.length) return null;
  return groupsLocal.find((groupLocal2) => groupLocal2.id === responseLocal.grupo_id) ?? null;
}
