export async function lerPaginasDeUso<T extends { id: string }>(
  page: (
    after: string | null,
    size: number,
  ) => PromiseLike<{
    data: T[] | null;
    error: unknown;
  }>,
): Promise<T[]> {
  const size = 500;
  const all: T[] = [];
  let after: string | null = null;
  for (;;) {
    const { data, error } = await page(after, size);
    if (error) throw new Error("usage_page_failed");
    const rows = data ?? [];
    if (rows.length === 0) return all;
    const last = rows[rows.length - 1]!.id;
    if (!last || (after !== null && last <= after)) throw new Error("usage_cursor_stalled");
    all.push(...rows);
    after = last;
  }
}
