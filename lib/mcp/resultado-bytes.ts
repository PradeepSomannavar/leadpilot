
export function tamanhoDoResultado(result: unknown): number | undefined {
  try {
    const text = JSON.stringify(result);
    return text === undefined ? undefined : Buffer.byteLength(text, "utf8");
  } catch {
    return undefined;
  }
}
