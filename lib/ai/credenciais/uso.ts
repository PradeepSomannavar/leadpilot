
export interface AgenteResumo {
  id: string;
  name: string;
  archived_at: string | null;
  published_version_id: string | null;
}

export interface VersaoVinculada {
  id: string;
  credential_id: string;

  version_number?: number | null;

  status?: string | null;

  ai_agents?: AgenteResumo | AgenteResumo[] | null;
}


export interface VersaoQueBloqueia {
  versionId: string;
  versionNumber: number | null;
  status: string | null;
  agentName: string;
}

function agentFrom(row: VersaoVinculada): AgenteResumo | null {
  if (Array.isArray(row.ai_agents)) return row.ai_agents[0] ?? null;
  return row.ai_agents ?? null;
}


export function contarUsoQueBloqueia(rows: VersaoVinculada[]): Record<string, number> {
  const map: Record<string, number> = {};
  for (const row of rows) {
    map[row.credential_id] = (map[row.credential_id] ?? 0) + 1;
  }
  return map;
}


export function versoesQueBloqueiam(
  rows: VersaoVinculada[],
): Record<string, VersaoQueBloqueia[]> {
  const map: Record<string, VersaoQueBloqueia[]> = {};
  for (const row of rows) {
    const agent = agentFrom(row);
    (map[row.credential_id] ??= []).push({
      versionId: row.id,
      versionNumber: row.version_number ?? null,
      status: row.status ?? null,
      agentName: agent?.name?.trim() || "",
    });
  }
  return map;
}


export function versoesCongeladas(versions: VersaoQueBloqueia[]): VersaoQueBloqueia[] {
  return versions.filter((v) => v.status !== "draft");
}
