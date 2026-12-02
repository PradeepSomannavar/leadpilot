const LIMIT_OF_NAME = 78;

export function remetenteComNome(address: string, name?: string): string {
  const clean = Array.from(
    (name ?? "")
      .replace(/[\p{Cc}\p{Zl}\p{Zp}]/gu, " ")
      .replace(/[<>"\\]/g, "")
      .replace(/\s+/g, " ")
      .trim(),
  )
    .slice(0, LIMIT_OF_NAME)
    .join("")
    .trim();
  if (clean.length === 0) return address;
  return /[()[\]:;@,.]/.test(clean) ? `"${clean}" <${address}>` : `${clean} <${address}>`;
}
