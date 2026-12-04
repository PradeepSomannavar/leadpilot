
export function hasNoVisibleContent(text: string | null | undefined): boolean {
  return /^[\s\p{Cf}]*$/u.test(text ?? "");
}
