/**
 * O cabeçalho `From:` com nome de exibição — um lugar só para os dois
 * transportes (`resend.ts` e `smtp.ts`).
 */
const LIMITE_DO_NOME = 78;

export function remetenteComNome(endereco: string, nome?: string): string {
  const limpo = Array.from(
    (nome ?? "")
      .replace(/[\p{Cc}\p{Zl}\p{Zp}]/gu, " ")
      .replace(/[<>"\\]/g, "")
      .replace(/\s+/g, " ")
      .trim(),
  )
    .slice(0, LIMITE_DO_NOME)
    .join("")
    .trim();
  if (limpo.length === 0) return endereco;
  return /[()[\]:;@,.]/.test(limpo) ? `"${limpo}" <${endereco}>` : `${limpo} <${endereco}>`;
}
