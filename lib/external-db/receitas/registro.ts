
import { RECEITA_WOOCOMMERCE_PRODUTOS } from "./woocommerce";
import { RECEITA_WORDPRESS_CONTEUDO } from "./wordpress-conteudo";
import { RECEITA_TABELA_DIRETA } from "./tabela-direta";
import type { DefinicaoDeReceita } from "./tipos";


export const RECEITAS: ReadonlyMap<string, DefinicaoDeReceita> = new Map([
  [RECEITA_WOOCOMMERCE_PRODUTOS.id, RECEITA_WOOCOMMERCE_PRODUTOS],
  [RECEITA_WORDPRESS_CONTEUDO.id, RECEITA_WORDPRESS_CONTEUDO],
  [RECEITA_TABELA_DIRETA.id, RECEITA_TABELA_DIRETA],
]);


export const IDS_DAS_RECEITAS: readonly string[] = [...RECEITAS.keys()];


export function receitaDe(id: string): DefinicaoDeReceita | undefined {
  return RECEITAS.get(id);
}
