/** Texto sem nada visível é texto vazio para a bolha do cliente (spec 28). */
export function semConteudoVisivel(texto: string | null | undefined): boolean {
  return /^[\s\p{Cf}]*$/u.test(texto ?? "");
}
