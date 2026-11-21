/**
 * Funções de escape para MySQL, em um só lugar para ser reutilizado por todas
 * as famílias de receitas (woocommerce e o conteúdo do WordPress hoje …
 */

export function quotarIdentificadorMysql(nome: string): string {
  return `\`${nome.replace(/`/g, "``")}\``;
}

export function escaparLikeMysql(valor: string): string {
  return valor.replace(/!/g, "!!").replace(/%/g, "!%").replace(/_/g, "!_");
}
