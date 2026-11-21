/** A REGRA de "esta credencial pode ser excluída?" — e o número que a explica. */
export interface AgenteResumo {
  id: string;
  name: string;
  archived_at: string | null;
  published_version_id: string | null;
}

export interface VersaoVinculada {
  id: string;
  credential_id: string;
  /** Número da versão, para a mensagem dizer qual repontar. */
  version_number?: number | null;
  /** `draft` | `published` | `superseded` | `archived` — informativo na recusa. */
  status?: string | null;
  /**
   * O join com o agente. Opcional de propósito: CONTAR não precisa dele (só o
   * `credential_id` importa), e a tela busca o mínimo — quem precisa do nome é …
   */
  ai_agents?: AgenteResumo | AgenteResumo[] | null;
}

/** O que trava a exclusão, em uma linha por versão — para a mensagem do DELETE. */
export interface VersaoQueBloqueia {
  versionId: string;
  versionNumber: number | null;
  status: string | null;
  agentName: string;
}

function agenteDe(linha: VersaoVinculada): AgenteResumo | null {
  if (Array.isArray(linha.ai_agents)) return linha.ai_agents[0] ?? null;
  return linha.ai_agents ?? null;
}

/**
 * Quantas versões de agente referenciam cada credencial. É exatamente o que a
 * FK `ON DELETE RESTRICT` considera — nada menos, nada mais.
 */
export function contarUsoQueBloqueia(linhas: VersaoVinculada[]): Record<string, number> {
  const mapa: Record<string, number> = {};
  for (const linha of linhas) {
    mapa[linha.credential_id] = (mapa[linha.credential_id] ?? 0) + 1;
  }
  return mapa;
}

/** Quem trava, com nome e versão, para a recusa do DELETE dizer ONDE ir. */
export function versoesQueBloqueiam(
  linhas: VersaoVinculada[],
): Record<string, VersaoQueBloqueia[]> {
  const mapa: Record<string, VersaoQueBloqueia[]> = {};
  for (const linha of linhas) {
    const agente = agenteDe(linha);
    (mapa[linha.credential_id] ??= []).push({
      versionId: linha.id,
      versionNumber: linha.version_number ?? null,
      status: linha.status ?? null,
      agentName: agente?.name?.trim() || "",
    });
  }
  return mapa;
}

/** As versões que o banco NÃO deixa mais repontar. */
export function versoesCongeladas(versoes: VersaoQueBloqueia[]): VersaoQueBloqueia[] {
  return versoes.filter((v) => v.status !== "draft");
}
