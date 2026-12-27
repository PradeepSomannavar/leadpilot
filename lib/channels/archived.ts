
export const ARCHIVED_AT = "archived_at";

const COLUMN_MISSING = new Set(["42703", "PGRST204"]);

export interface DbErrorLike {
  code?: string | null;
  message?: string | null;
}

export function isArchivedColumnMissing(error: DbErrorLike | null | undefined): boolean {
  if (!error) return false;
  return COLUMN_MISSING.has(error.code ?? "") && (error.message ?? "").includes(ARCHIVED_AT);
}

export async function queryTolerantToMissingArchived<R extends { error: DbErrorLike | null }>(
  withArchived: () => PromiseLike<R>,
  withoutArchived: () => PromiseLike<R>,
): Promise<R & { schemaOutdated: boolean }> {
  const first = await withArchived();
  if (!isArchivedColumnMissing(first.error)) return { ...first, schemaOutdated: false };
  const fallback = await withoutArchived();
  return { ...fallback, schemaOutdated: true };
}
