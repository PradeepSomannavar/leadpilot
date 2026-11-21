/** A BUSCA DA TELA DE PRODUTOS — a mesma régua para a página e para a rota. */
import { buscaValeConsulta, normalizarTermoDeBusca } from "@/lib/inbox/termo-de-busca";

/** Produtos por página na tela. */
export const PRODUTOS_POR_PAGINA = 50;

/**
 * O filtro `or=` da busca, ou `null` quando o termo não vale uma consulta
 * (vazio, curto demais ou só pontuação).
 */
export function filtroDaBuscaDoCatalogo(bruto: string | null | undefined): string | null {
  const termo = (bruto ?? "").trim();
  if (!buscaValeConsulta(termo)) return null;
  const s = normalizarTermoDeBusca(termo.replace(/[()]/g, " ")).replace(/[\\%_]/g, (m) => `\\${m}`);
  return ["nome", "codigo", "marca", "categoria"].map((c) => `${c}.ilike.*${s}*`).join(",");
}

/**
 * A página pedida, quando a URL pede uma de verdade: inteiro ≥ 1, escrito só
 * com dígitos. `null` para ausente ou inválida (`0`, `-3`, `abc`, `2x`).
 */
export function paginaPedida(bruto: string | null | undefined): number | null {
  if (bruto === null || bruto === undefined || !/^\d+$/.test(bruto.trim())) return null;
  const n = Number(bruto.trim());
  return Number.isSafeInteger(n) && n >= 1 ? n : null;
}

/** A página pedida na URL, sempre um inteiro ≥ 1 (a 1 quando ausente ou inválida). */
export function paginaDaUrl(bruto: string | null | undefined): number {
  return paginaPedida(bruto) ?? 1;
}

/** O intervalo `range(de, ate)` do PostgREST para a página. */
export function intervaloDaPagina(pagina: number, porPagina = PRODUTOS_POR_PAGINA): [number, number] {
  const de = (pagina - 1) * porPagina;
  return [de, de + porPagina - 1];
}

/**
 * Página além da última. O PostgREST NÃO devolve lista vazia quando o `range`
 * começa depois do total:
 */
export const FAIXA_ALEM_DO_FIM = "PGRST103";

/** A última página que existe para `total` produtos (1 quando não há nenhum). */
export function ultimaPagina(total: number, porPagina = PRODUTOS_POR_PAGINA): number {
  return Math.max(1, Math.ceil(total / porPagina));
}

/** A query string da tela: busca vazia e página 1 ficam de fora. */
export function queryDaTela(busca: string, pagina: number): string {
  const qs = new URLSearchParams();
  if (busca.trim() !== "") qs.set("busca", busca.trim());
  if (pagina > 1) qs.set("pagina", String(pagina));
  const s = qs.toString();
  return s ? `?${s}` : "";
}
