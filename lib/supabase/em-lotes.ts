export const IDS_PER_BATCH = 100;

function weightInUrl(id: string): number {
  return encodeURIComponent(`"${id}",`).length;
}

export async function fetchInBatches<T>(
  ids: readonly string[],
  query: (batch: string[]) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
  options: {
    bytesPorLote?: number;
  } = {},
): Promise<{ data: T[]; error: { message: string } | null }> {
  if (ids.length === 0) return { data: [], error: null };
  const batches: string[][] = [];
  if (options.bytesPorLote === undefined) {
    for (let i = 0; i < ids.length; i += IDS_PER_BATCH) {
      batches.push(ids.slice(i, i + IDS_PER_BATCH));
    }
  } else {
    let current: string[] = [];
    let bytes = 0;
    for (const id of ids) {
      const weight = weightInUrl(id);
      if (current.length > 0 && (bytes + weight > options.bytesPorLote || current.length >= IDS_PER_BATCH)) {
        batches.push(current);
        current = [];
        bytes = 0;
      }
      current.push(id);
      bytes += weight;
    }
    if (current.length > 0) batches.push(current);
  }
  const responses = await Promise.all(batches.map((batchLocal) => query(batchLocal)));
  const data: T[] = [];
  for (const r of responses) {
    if (r.error) return { data: [], error: r.error };
    data.push(...(r.data ?? []));
  }
  return { data, error: null };
}
