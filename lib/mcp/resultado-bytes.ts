/** O tamanho, em bytes, do JSON que uma ferramenta devolve ao modelo. */
export function tamanhoDoResultado(resultado: unknown): number | undefined {
  try {
    const texto = JSON.stringify(resultado);
    return texto === undefined ? undefined : Buffer.byteLength(texto, "utf8");
  } catch {
    return undefined;
  }
}
