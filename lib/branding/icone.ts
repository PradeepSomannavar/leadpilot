/** A letra que vai no ícone da aba — e o caso em que NÃO vai letra nenhuma. */

import { baseDoStorage, urlPublicaDoLogo } from "./logo";

/**
 * A primeira letra ou dígito de `nome`, em caixa alta. `null` quando o nome não
 * tem nenhum — aí o ícone é só a cor da marca.
 */
export function letraDoIcone(nome: string): string | null {
  for (const caractere of nome.trim()) {
    if (/\p{L}|\p{N}/u.test(caractere)) return caractere.toUpperCase();
  }
  return null;
}

/** A rota que desenha o ícone (cor + inicial) — o padrão sem arquivo subido. */
export const ICONE_DESENHADO = "/icon";

/** Para onde o `<link rel="icon">` aponta. */
export function iconeDaAba(
  faviconPath: string | null | undefined,
  base: string = baseDoStorage(),
): string {
  const caminho = (faviconPath ?? "").trim();
  if (caminho.length === 0 || base.length === 0) return ICONE_DESENHADO;
  return urlPublicaDoLogo(caminho, base);
}

/**
 * O `?v=` dos ícones do app instalado: muda quando o operador troca o arquivo,
 * para o navegador não ficar com o PNG antigo.
 */
export function sufixoDoIcone(faviconPath: string | null | undefined): string {
  return faviconPath ? `?v=${encodeURIComponent(faviconPath)}` : "";
}
