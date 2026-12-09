
import { WOOCOMMERCE_PRODUCTS_RECIPE } from "./woocommerce";
import { RECEITA_WORDPRESS_CONTEUDO } from "./wordpress-conteudo";
import { DIRECT_TABLE_RECIPE } from "./tabela-direta";
import type { RecipeDefinition } from "./tipos";


export const RECIPES: ReadonlyMap<string, RecipeDefinition> = new Map([
  [WOOCOMMERCE_PRODUCTS_RECIPE.id, WOOCOMMERCE_PRODUCTS_RECIPE],
  [RECEITA_WORDPRESS_CONTEUDO.id, RECEITA_WORDPRESS_CONTEUDO],
  [DIRECT_TABLE_RECIPE.id, DIRECT_TABLE_RECIPE],
]);


export const RECIPE_IDS: readonly string[] = [...RECIPES.keys()];


export function receitaDe(id: string): RecipeDefinition | undefined {
  return RECIPES.get(id);
}
