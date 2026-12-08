
export interface AgentSummary {
  id: string;
  name: string;
  archived_at: string | null;
  published_version_id: string | null;
}

export interface LinkedVersion {
  id: string;
  credential_id: string;

  version_number?: number | null;

  status?: string | null;

  ai_agents?: AgentSummary | AgentSummary[] | null;
}


export interface BlockingVersion {
  versionId: string;
  versionNumber: number | null;
  status: string | null;
  agentName: string;
}

function agentFrom(row: LinkedVersion): AgentSummary | null {
  if (Array.isArray(row.ai_agents)) return row.ai_agents[0] ?? null;
  return row.ai_agents ?? null;
}


export function countBlockingUsage(rows: LinkedVersion[]): Record<string, number> {
  const map: Record<string, number> = {};
  for (const row of rows) {
    map[row.credential_id] = (map[row.credential_id] ?? 0) + 1;
  }
  return map;
}


export function blockingVersions(
  rows: LinkedVersion[],
): Record<string, BlockingVersion[]> {
  const map: Record<string, BlockingVersion[]> = {};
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


export function frozenVersions(versions: BlockingVersion[]): BlockingVersion[] {
  return versions.filter((v) => v.status !== "draft");
}
