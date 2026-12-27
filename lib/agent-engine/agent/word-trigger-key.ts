
export function readKeywordFilter(triggerConfig: unknown): RegExp | null {
  if (typeof triggerConfig !== 'object' || triggerConfig === null) return null;
  const filters = (triggerConfig as { filters?: unknown }).filters;
  if (typeof filters !== 'object' || filters === null) return null;
  const value = (filters as { keyword_regex?: unknown }).keyword_regex;
  if (typeof value !== 'string') return null;
  const texto = value.trim();
  if (texto === '') return null;
  try {
    return new RegExp(texto, 'i');
  } catch {
    return null;
  }
}

const MARKER_OF_MEDIA = /^\[[a-z_]+\]$/i;

export function bodyHasText(body: string | null): boolean {
  if (body === null) return false;
  const texto = body.trim();
  if (texto === '') return false;
  return !MARKER_OF_MEDIA.test(texto);
}

export function turnTriggersOnKeyword(filter: RegExp | null, bodyLocal: string | null): boolean {
  if (filter === null) return true;
  if (!bodyHasText(bodyLocal)) return true;
  return filter.test(bodyLocal as string);
}

export function turnTriggersOnMessages(
  filterLocal: RegExp | null,
  bodies: readonly (string | null)[],
): boolean {
  if (filterLocal === null) return true;
  if (bodies.length === 0) return true;
  return bodies.some((bodyLocal2) => turnTriggersOnKeyword(filterLocal, bodyLocal2));
}
