

export interface FiltrosLembrados {
  channel_session_id?: string;
  onlyUnread?: boolean;
}

type StorageAccess = Pick<Storage, "getItem" | "setItem">;

export const CHAVE_DOS_FILTROS = "inbox:filtros-lembrados:v1";

function readAll(storage: StorageAccess): Record<string, FiltrosLembrados> {
  try {
    const raw = JSON.parse(storage.getItem(CHAVE_DOS_FILTROS) ?? "{}");
    return raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  } catch {
    return {};
  }
}


export function lerFiltrosLembrados(storage: StorageAccess | null, orgId: string): FiltrosLembrados {
  if (!storage) return {};
  const f = readAll(storage)[orgId];
  if (!f || typeof f !== "object") return {};
  const output: FiltrosLembrados = {};
  if (typeof f.channel_session_id === "string" && f.channel_session_id) output.channel_session_id = f.channel_session_id;
  if (f.onlyUnread === true) output.onlyUnread = true;
  return output;
}


export function gravarFiltrosLembrados(
  storage: StorageAccess | null,
  orgId: string,
  filters: FiltrosLembrados,
): void {
  if (!storage) return;
  const all = readAll(storage);
  all[orgId] = {
    ...(filters.channel_session_id ? { channel_session_id: filters.channel_session_id } : {}),
    ...(filters.onlyUnread ? { onlyUnread: true } : {}),
  };
  try {
    storage.setItem(CHAVE_DOS_FILTROS, JSON.stringify(all));
  } catch {
    // Quota cheia ou armazenamento bloqueado: o filtro só não fica lembrado.
  }
}
