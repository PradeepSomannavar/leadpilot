/** `channel_sessions.archived_at` — e o que fazer quando a coluna ainda não existe. */

/** Coluna que separa canal vivo de canal excluído pelo usuário. */
export const ARCHIVED_AT = "archived_at";

/** "Coluna não existe" chega em `error.code` de DUAS formas, pela mesma causa: */
const COLUNA_AUSENTE = new Set(["42703", "PGRST204"]);

export interface DbErrorLike {
  code?: string | null;
  message?: string | null;
}

/** O erro é "a migration 0106 não rodou neste banco" — e não um erro de verdade. */
export function isArchivedColumnMissing(error: DbErrorLike | null | undefined): boolean {
  if (!error) return false;
  return COLUNA_AUSENTE.has(error.code ?? "") && (error.message ?? "").includes(ARCHIVED_AT);
}

/**
 * Roda a consulta que depende de `archived_at` e, só se o banco não tiver a
 * coluna, roda a alternativa sem ela.
 */
export async function queryTolerantToMissingArchived<R extends { error: DbErrorLike | null }>(
  withArchived: () => PromiseLike<R>,
  withoutArchived: () => PromiseLike<R>,
): Promise<R & { schemaOutdated: boolean }> {
  const first = await withArchived();
  if (!isArchivedColumnMissing(first.error)) return { ...first, schemaOutdated: false };
  const fallback = await withoutArchived();
  return { ...fallback, schemaOutdated: true };
}
