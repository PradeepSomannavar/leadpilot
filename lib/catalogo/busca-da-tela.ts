
import { buscaValeConsulta, normalizarTermoDeBusca } from "@/lib/inbox/termo-de-busca";


export const PRODUTOS_POR_PAGINA = 50;


export function filtroDaBuscaDoCatalogo(raw: string | null | undefined): string | null {
  const term = (raw ?? "").trim();
  if (!buscaValeConsulta(term)) return null;
  const s = normalizarTermoDeBusca(term.replace(/[()]/g, " ")).replace(/[\\%_]/g, (m) => `\\${m}`);
  return ["nome", "codigo", "marca", "categoria"].map((c) => `${c}.ilike.*${s}*`).join(",");
}


export function paginaPedida(raw: string | null | undefined): number | null {
  if (raw === null || raw === undefined || !/^\d+$/.test(raw.trim())) return null;
  const n = Number(raw.trim());
  return Number.isSafeInteger(n) && n >= 1 ? n : null;
}


export function paginaDaUrl(raw: string | null | undefined): number {
  return paginaPedida(raw) ?? 1;
}


export function intervaloDaPagina(page: number, perPage = PRODUTOS_POR_PAGINA): [number, number] {
  const from = (page - 1) * perPage;
  return [from, from + perPage - 1];
}


export const FAIXA_ALEM_DO_FIM = "PGRST103";


export function ultimaPagina(total: number, perPage = PRODUTOS_POR_PAGINA): number {
  return Math.max(1, Math.ceil(total / perPage));
}


export function queryDaTela(search: string, page: number): string {
  const qs = new URLSearchParams();
  if (search.trim() !== "") qs.set("busca", search.trim());
  if (page > 1) qs.set("pagina", String(page));
  const s = qs.toString();
  return s ? `?${s}` : "";
}
