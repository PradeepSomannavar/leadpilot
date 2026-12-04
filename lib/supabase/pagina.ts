import { IDS_POR_LOTE } from "./em-lotes";

export const TAMANHO_DA_PAGINA = 1000;
export const PAGINAS_MAXIMAS = 5;

export async function lerPaginado<T>(
  page: (
    start: number,
    end: number,
    countLocal: boolean,
  ) => PromiseLike<{ data: T[] | null; error: { message: string } | null; count: number | null }>,
 ): Promise<{ linhas: T[]; truncado: boolean; erro: string | null }> {
  const rows: T[] = [];
  let total: number | null = null;
  for (let i = 0; i < PAGINAS_MAXIMAS; i++) {
    const { data, error, count } = await page(
      rows.length,
      rows.length + TAMANHO_DA_PAGINA - 1,
      i === 0,
    );
  if (error) return { linhas: rows, truncado: false, erro: error.message };
    if (i === 0) total = count;
    const batch = data ?? [];
    rows.push(...batch);
    if (batch.length === 0 || (total !== null && rows.length >= total)) {
  return { linhas: rows, truncado: false, erro: null };
    }
  }
  return { linhas: rows, truncado: true, erro: null };
}

export async function lerPaginadoEmLotes<T>(
  ids: readonly string[],
  pageLocal: (
    batchLocal: string[],
    startLocal: number,
    endLocal: number,
    countLocal2: boolean,
  ) => PromiseLike<{
    data: T[] | null;
    error: { message: string } | null;
    count: number | null;
  }>,
 ): Promise<{ linhas: T[]; truncado: boolean; erro: string | null }> {
  if (ids.length === 0) return { linhas: [], truncado: false, erro: null };
  const rowsLocal: T[] = [];
  let truncated = false;
  for (let i = 0; i < ids.length; i += IDS_POR_LOTE) {
    const batchLocal2 = ids.slice(i, i + IDS_POR_LOTE);
    const r = await lerPaginado<T>((startLocal2, endLocal2, countLocal3) => pageLocal(batchLocal2, startLocal2, endLocal2, countLocal3));
  if (r.erro) return { linhas: rowsLocal, truncado: false, erro: r.erro };
    rowsLocal.push(...r.linhas);
    if (r.truncado) truncated = true;
  }
  return { linhas: rowsLocal, truncado: truncated, erro: null };
}
