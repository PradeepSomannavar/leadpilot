
import { MAX_COLUNAS_POR_FONTE, MAX_DESCRICAO, MAX_FONTES, fontesSchema, type Fonte } from "./fontes";


export interface TabelaDoCatalogo {
  schema: string;
  nome: string;
  tipo: "tabela" | "view" | "outro";
  colunas: ReadonlyArray<{ nome: string }>;
}

function key(schema: string, table: string): string {
  return `${schema}\u0000${table}`;
}

export function indiceDaFonte(list: readonly Fonte[], schema: string, tableLocal: string): number {
  return list.findIndex((f) => f.schema === schema && f.tabela === tableLocal);
}

export function estaMarcada(listLocal: readonly Fonte[], schema: string, tableLocal2: string): boolean {
  return indiceDaFonte(listLocal, schema, tableLocal2) >= 0;
}


export function colunasIniciais(tableLocal3: TabelaDoCatalogo, columnOfCustomer: string | null): string[] {
  const names = tableLocal3.colunas.map((c) => c.nome);
  if (names.length <= MAX_COLUNAS_POR_FONTE) return names;
  const cut = names.slice(0, MAX_COLUNAS_POR_FONTE);
  if (columnOfCustomer !== null && names.includes(columnOfCustomer) && !cut.includes(columnOfCustomer)) {
    return [...cut.slice(0, MAX_COLUNAS_POR_FONTE - 1), columnOfCustomer];
  }
  return cut;
}


export function alternarTabela(
  listLocal2: readonly Fonte[],
  tableLocal4: TabelaDoCatalogo,
  columnOfCustomerLocal: string | null,
): Fonte[] {
  const i = indiceDaFonte(listLocal2, tableLocal4.schema, tableLocal4.nome);
  if (i >= 0) return listLocal2.filter((_, k) => k !== i);
  if (listLocal2.length >= MAX_FONTES) return [...listLocal2];
  const columns = colunasIniciais(tableLocal4, columnOfCustomerLocal);
  if (columns.length === 0) return [...listLocal2];
  return [...listLocal2, { schema: tableLocal4.schema, tabela: tableLocal4.nome, colunas: columns, descricao: "" }];
}


export function alternarColuna(
  listLocal3: readonly Fonte[],
  tableLocal5: TabelaDoCatalogo,
  column: string,
  columnOfCustomerLocal2: string | null,
): Fonte[] {
  const i = indiceDaFonte(listLocal3, tableLocal5.schema, tableLocal5.nome);
  if (i < 0) return [...listLocal3];
  const f = listLocal3[i]!;
  const all = tableLocal5.colunas.map((c) => c.nome);
  const current = new Set(f.colunas ?? all);
  if (current.has(column)) {
    if (column === columnOfCustomerLocal2) return [...listLocal3];
    if (current.size <= 1) return [...listLocal3];
    current.delete(column);
  } else {
    if (!all.includes(column)) return [...listLocal3];
    if (current.size >= MAX_COLUNAS_POR_FONTE) return [...listLocal3];
    current.add(column);
  }
  const columnsLocal = all.filter((name) => current.has(name));
  return listLocal3.map((x, k) => (k === i ? { ...x, colunas: columnsLocal } : x));
}


export function usarTodasAsColunas(listLocal4: readonly Fonte[], schema: string, tableLocal6: string): Fonte[] {
  return listLocal4.map((f) => (f.schema === schema && f.tabela === tableLocal6 ? { ...f, colunas: null } : f));
}


export function usarColunasMarcadas(
  listLocal5: readonly Fonte[],
  tableLocal7: TabelaDoCatalogo,
  columnOfCustomerLocal3: string | null,
): Fonte[] {
  return listLocal5.map((f) =>
    f.schema === tableLocal7.schema && f.tabela === tableLocal7.nome && f.colunas === null
      ? { ...f, colunas: colunasIniciais(tableLocal7, columnOfCustomerLocal3) }
      : f,
  );
}

export function definirDescricao(listLocal6: readonly Fonte[], schema: string, tableLocal8: string, text: string): Fonte[] {
  const description = text.slice(0, MAX_DESCRICAO);
  return listLocal6.map((f) => (f.schema === schema && f.tabela === tableLocal8 ? { ...f, descricao: description } : f));
}


export function marcarVisiveis(
  listLocal7: readonly Fonte[],
  visible: readonly TabelaDoCatalogo[],
  columnOfCustomerLocal4: string | null,
): { lista: Fonte[]; cortadas: number } {
  let currentLocal: Fonte[] = [...listLocal7];
  let cutLocal = 0;
  for (const tableLocal9 of visible) {
    if (estaMarcada(currentLocal, tableLocal9.schema, tableLocal9.nome)) continue;
    const after = alternarTabela(currentLocal, tableLocal9, columnOfCustomerLocal4);
    if (after.length === currentLocal.length) {
      cutLocal += 1;
      continue;
    }
    currentLocal = after;
  }
  return { lista: currentLocal, cortadas: cutLocal };
}

export function desmarcarVisiveis(listLocal8: readonly Fonte[], visibleLocal: readonly TabelaDoCatalogo[]): Fonte[] {
  const outside = new Set(visibleLocal.map((t) => key(t.schema, t.nome)));
  return listLocal8.filter((f) => !outside.has(key(f.schema, f.tabela)));
}

export function filtrarCatalogo<T extends TabelaDoCatalogo>(
  catalog: readonly T[],
  filterLocal: { busca: string; soViews: boolean },
): T[] {
  const term = filterLocal.busca.trim().toLowerCase();
  return catalog.filter((t) => {
    if (filterLocal.soViews && t.tipo !== "view") return false;
    if (term === "") return true;
    return `${t.schema}.${t.nome}`.toLowerCase().includes(term);
  });
}


export function fontesNaoEncontradas(listLocal9: readonly Fonte[], catalogLocal: readonly TabelaDoCatalogo[]): Fonte[] {
  const existing = new Set(catalogLocal.map((t) => key(t.schema, t.nome)));
  return listLocal9.filter((f) => !existing.has(key(f.schema, f.tabela)));
}

export function contarLiberadas(
  listLocal10: readonly Fonte[],
  catalogLocal2: readonly TabelaDoCatalogo[],
): { liberadas: number; total: number } {
  const existingLocal = new Set(catalogLocal2.map((t) => key(t.schema, t.nome)));
  return {
    liberadas: listLocal10.filter((f) => existingLocal.has(key(f.schema, f.tabela))).length,
    total: catalogLocal2.length,
  };
}

function columnsEqual(a: string[] | null, b: string[] | null): boolean {
  if (a === null || b === null) return a === b;
  return a.length === b.length && a.every((nameLocal, i) => nameLocal === b[i]);
}


export function rascunhoMudou(
  saved: { modo: string; fontes: readonly Fonte[] },
  draft: { modo: string; fontes: readonly Fonte[] },
): boolean {
  if (saved.modo !== draft.modo) return true;
  if (saved.fontes.length !== draft.fontes.length) return true;
  return saved.fontes.some((a, i) => {
    const b = draft.fontes[i]!;
    return a.schema !== b.schema || a.tabela !== b.tabela || a.descricao !== b.descricao || !columnsEqual(a.colunas, b.colunas);
  });
}


export function listaValida(listLocal11: readonly Fonte[]): boolean {
  return fontesSchema.safeParse(listLocal11).success;
}


export function tabelaSemColunaDoCliente(tableLocal10: TabelaDoCatalogo, columnOfCustomerLocal5: string | null): boolean {
  if (columnOfCustomerLocal5 === null) return false;
  return !tableLocal10.colunas.some((c) => c.nome === columnOfCustomerLocal5);
}
