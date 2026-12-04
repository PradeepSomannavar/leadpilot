
export function semConteudoVisivel(text: string | null | undefined): boolean {
  return /^[\s\p{Cf}]*$/u.test(text ?? "");
}
