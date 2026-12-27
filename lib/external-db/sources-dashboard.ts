
import { MAX_COLUMNS_PER_SOURCE, MAX_DESCRICAO, MAX_SOURCES, sourcesSchema, type Source } from "./sources";


export interface CatalogTable {
  schema: string;
  nome: string;
  tipo: "tabela" | "view" | "outro";
  colunas: ReadonlyArray<{ nome: string }>;
}

function key(schema: string, table: string): string {
  return `${schema}\u0000${table}`;
}

export function sourceIndex(list: readonly Source[], schema: string, tableLocal: string): number {
  return list.findIndex((f) => f.schema === schema && f.tabela === tableLocal);
}

export function isChecked(listLocal: readonly Source[], schema: string, tableLocal2: string): boolean {
  return sourceIndex(listLocal, schema, tableLocal2) >= 0;
}


export function initialColumns(tableLocal3: CatalogTable, columnOfCustomer: string | null): string[] {
  const names = tableLocal3.colunas.map((c) => c.nome);
  if (names.length <= MAX_COLUMNS_PER_SOURCE) return names;
  const cut = names.slice(0, MAX_COLUMNS_PER_SOURCE);
  if (columnOfCustomer !== null && names.includes(columnOfCustomer) && !cut.includes(columnOfCustomer)) {
    return [...cut.slice(0, MAX_COLUMNS_PER_SOURCE - 1), columnOfCustomer];
  }
  return cut;
}


export function toggleTable(
  listLocal2: readonly Source[],
  tableLocal4: CatalogTable,
  columnOfCustomerLocal: string | null,
): Source[] {
  const i = sourceIndex(listLocal2, tableLocal4.schema, tableLocal4.nome);
  if (i >= 0) return listLocal2.filter((_, k) => k !== i);
  if (listLocal2.length >= MAX_SOURCES) return [...listLocal2];
  const columns = initialColumns(tableLocal4, columnOfCustomerLocal);
  if (columns.length === 0) return [...listLocal2];
  return [...listLocal2, { schema: tableLocal4.schema, tabela: tableLocal4.nome, colunas: columns, descricao: "" }];
}


export function toggleColumn(
  listLocal3: readonly Source[],
  tableLocal5: CatalogTable,
  column: string,
  columnOfCustomerLocal2: string | null,
): Source[] {
  const i = sourceIndex(listLocal3, tableLocal5.schema, tableLocal5.nome);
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
    if (current.size >= MAX_COLUMNS_PER_SOURCE) return [...listLocal3];
    current.add(column);
  }
  const columnsLocal = all.filter((name) => current.has(name));
  return listLocal3.map((x, k) => (k === i ? { ...x, colunas: columnsLocal } : x));
}


export function useAllColumns(listLocal4: readonly Source[], schema: string, tableLocal6: string): Source[] {
  return listLocal4.map((f) => (f.schema === schema && f.tabela === tableLocal6 ? { ...f, colunas: null } : f));
}


export function useCheckedColumns(
  listLocal5: readonly Source[],
  tableLocal7: CatalogTable,
  columnOfCustomerLocal3: string | null,
): Source[] {
  return listLocal5.map((f) =>
    f.schema === tableLocal7.schema && f.tabela === tableLocal7.nome && f.colunas === null
      ? { ...f, colunas: initialColumns(tableLocal7, columnOfCustomerLocal3) }
      : f,
  );
}

export function setDescription(listLocal6: readonly Source[], schema: string, tableLocal8: string, text: string): Source[] {
  const description = text.slice(0, MAX_DESCRICAO);
  return listLocal6.map((f) => (f.schema === schema && f.tabela === tableLocal8 ? { ...f, descricao: description } : f));
}


export function checkVisible(
  listLocal7: readonly Source[],
  visible: readonly CatalogTable[],
  columnOfCustomerLocal4: string | null,
): { lista: Source[]; cortadas: number } {
  let currentLocal: Source[] = [...listLocal7];
  let cutLocal = 0;
  for (const tableLocal9 of visible) {
    if (isChecked(currentLocal, tableLocal9.schema, tableLocal9.nome)) continue;
    const after = toggleTable(currentLocal, tableLocal9, columnOfCustomerLocal4);
    if (after.length === currentLocal.length) {
      cutLocal += 1;
      continue;
    }
    currentLocal = after;
  }
  return { lista: currentLocal, cortadas: cutLocal };
}

export function uncheckVisible(listLocal8: readonly Source[], visibleLocal: readonly CatalogTable[]): Source[] {
  const outside = new Set(visibleLocal.map((t) => key(t.schema, t.nome)));
  return listLocal8.filter((f) => !outside.has(key(f.schema, f.tabela)));
}

export function filterCatalog<T extends CatalogTable>(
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


export function missingSources(listLocal9: readonly Source[], catalogLocal: readonly CatalogTable[]): Source[] {
  const existing = new Set(catalogLocal.map((t) => key(t.schema, t.nome)));
  return listLocal9.filter((f) => !existing.has(key(f.schema, f.tabela)));
}

export function countAllowed(
  listLocal10: readonly Source[],
  catalogLocal2: readonly CatalogTable[],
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


export function hasDraftChanged(
  saved: { modo: string; fontes: readonly Source[] },
  draft: { modo: string; fontes: readonly Source[] },
): boolean {
  if (saved.modo !== draft.modo) return true;
  if (saved.fontes.length !== draft.fontes.length) return true;
  return saved.fontes.some((a, i) => {
    const b = draft.fontes[i]!;
    return a.schema !== b.schema || a.tabela !== b.tabela || a.descricao !== b.descricao || !columnsEqual(a.colunas, b.colunas);
  });
}


export function isListValid(listLocal11: readonly Source[]): boolean {
  return sourcesSchema.safeParse(listLocal11).success;
}


export function tableWithoutCustomerColumn(tableLocal10: CatalogTable, columnOfCustomerLocal5: string | null): boolean {
  if (columnOfCustomerLocal5 === null) return false;
  return !tableLocal10.colunas.some((c) => c.nome === columnOfCustomerLocal5);
}
