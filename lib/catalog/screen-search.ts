
import { isSearchWorthQuerying, normalizeSearchTerm } from "@/lib/inbox/termo-de-busca";


export const PRODUCTS_PER_PAGE = 50;


export function catalogSearchFilter(raw: string | null | undefined): string | null {
  const term = (raw ?? "").trim();
  if (!isSearchWorthQuerying(term)) return null;
  const s = normalizeSearchTerm(term.replace(/[()]/g, " ")).replace(/[\\%_]/g, (m) => `\\${m}`);
  return ["nome", "codigo", "marca", "categoria"].map((c) => `${c}.ilike.*${s}*`).join(",");
}


export function requestedPage(raw: string | null | undefined): number | null {
  if (raw === null || raw === undefined || !/^\d+$/.test(raw.trim())) return null;
  const n = Number(raw.trim());
  return Number.isSafeInteger(n) && n >= 1 ? n : null;
}


export function pageFromUrl(raw: string | null | undefined): number {
  return requestedPage(raw) ?? 1;
}


export function pageRange(page: number, perPage = PRODUCTS_PER_PAGE): [number, number] {
  const from = (page - 1) * perPage;
  return [from, from + perPage - 1];
}


export const RANGE_PAST_END = "PGRST103";


export function lastPage(total: number, perPage = PRODUCTS_PER_PAGE): number {
  return Math.max(1, Math.ceil(total / perPage));
}


export function viewQuery(search: string, page: number): string {
  const qs = new URLSearchParams();
  if (search.trim() !== "") qs.set("busca", search.trim());
  if (page > 1) qs.set("pagina", String(page));
  const s = qs.toString();
  return s ? `?${s}` : "";
}
