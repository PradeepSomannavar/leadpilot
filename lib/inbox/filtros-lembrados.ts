

export interface RememberedFilters {
  channel_session_id?: string;
  onlyUnread?: boolean;
}

type StorageAccess = Pick<Storage, "getItem" | "setItem">;

export const FILTERS_KEY = "inbox:filtros-lembrados:v1";

function readAll(storage: StorageAccess): Record<string, RememberedFilters> {
  try {
    const raw = JSON.parse(storage.getItem(FILTERS_KEY) ?? "{}");
    return raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  } catch {
    return {};
  }
}


export function readRememberedFilters(storage: StorageAccess | null, orgId: string): RememberedFilters {
  if (!storage) return {};
  const f = readAll(storage)[orgId];
  if (!f || typeof f !== "object") return {};
  const output: RememberedFilters = {};
  if (typeof f.channel_session_id === "string" && f.channel_session_id) output.channel_session_id = f.channel_session_id;
  if (f.onlyUnread === true) output.onlyUnread = true;
  return output;
}


export function saveRememberedFilters(
  storage: StorageAccess | null,
  orgId: string,
  filters: RememberedFilters,
): void {
  if (!storage) return;
  const all = readAll(storage);
  all[orgId] = {
    ...(filters.channel_session_id ? { channel_session_id: filters.channel_session_id } : {}),
    ...(filters.onlyUnread ? { onlyUnread: true } : {}),
  };
  try {
    storage.setItem(FILTERS_KEY, JSON.stringify(all));
  } catch {
    // Quota cheia ou armazenamento bloqueado: o filtro só não fica lembrado.
  }
}
