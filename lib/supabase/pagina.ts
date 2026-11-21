import { IDS_POR_LOTE } from "./em-lotes";

/** Leitura de uma tabela por PÁGINAS, com o fim provado — nunca por página curta. */
export const TAMANHO_DA_PAGINA = 1000;
export const PAGINAS_MAXIMAS = 5;

export async function lerPaginado<T>(
  pagina: (
    inicio: number,
    fim: number,
    contar: boolean,
  ) => PromiseLike<{ data: T[] | null; error: { message: string } | null; count: number | null }>,
): Promise<{ linhas: T[]; truncado: boolean; erro: string | null }> {
  const linhas: T[] = [];
  let total: number | null = null;
  for (let i = 0; i < PAGINAS_MAXIMAS; i++) {
    const { data, error, count } = await pagina(
      linhas.length,
      linhas.length + TAMANHO_DA_PAGINA - 1,
      i === 0,
    );
    if (error) return { linhas, truncado: false, erro: error.message };
    if (i === 0) total = count;
    const lote = data ?? [];
    linhas.push(...lote);
    if (lote.length === 0 || (total !== null && linhas.length >= total)) {
      return { linhas, truncado: false, erro: null };
    }
  }
  return { linhas, truncado: true, erro: null };
}

/** A MESMA prova de fim, aplicada a cada LOTE de um `.in(coluna, ids)`. */
export async function lerPaginadoEmLotes<T>(
  ids: readonly string[],
  pagina: (
    lote: string[],
    inicio: number,
    fim: number,
    contar: boolean,
  ) => PromiseLike<{
    data: T[] | null;
    error: { message: string } | null;
    count: number | null;
  }>,
): Promise<{ linhas: T[]; truncado: boolean; erro: string | null }> {
  if (ids.length === 0) return { linhas: [], truncado: false, erro: null };
  const linhas: T[] = [];
  let truncado = false;
  for (let i = 0; i < ids.length; i += IDS_POR_LOTE) {
    const lote = ids.slice(i, i + IDS_POR_LOTE);
    const r = await lerPaginado<T>((inicio, fim, contar) => pagina(lote, inicio, fim, contar));
    if (r.erro) return { linhas, truncado: false, erro: r.erro };
    linhas.push(...r.linhas);
    if (r.truncado) truncado = true;
  }
  return { linhas, truncado, erro: null };
}
