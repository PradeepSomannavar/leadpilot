/** O preenchimento dos moldes de e-mail: `{chave}` → valor. */
export function preencher(texto: string, valores: Readonly<Record<string, string>>): string {
  return Object.entries(valores).reduce(
    (acc, [chave, valor]) => acc.split(`{${chave}}`).join(valor),
    texto,
  );
}
