
export const TETO_DE_ENDERECO = 300;
export const TETO_DA_LISTA = 30;

export function normalizarEndereco(value: string): string {
  return value.trim().replace(/\s+/g, " ");
}

export function enderecoJaConhecido(list: readonly string[], candidate: string): boolean {
  const n = normalizarEndereco(candidate).toLowerCase();
  if (n.length === 0) return false;
  return list.some((item) => normalizarEndereco(item).toLowerCase() === n);
}

export function juntarEnderecos(
  saved: readonly string[],
  used: readonly string[],
  q = "",
): string[] {
  const term = normalizarEndereco(q).toLowerCase();
  const seen = new Set<string>();
  const output: string[] = [];
  for (const raw of [...saved, ...used]) {
    const n = normalizarEndereco(raw);
    if (n.length === 0) continue;
    const key = n.toLowerCase();
    if (seen.has(key)) continue;
    if (term.length > 0 && !key.includes(term)) continue;
    seen.add(key);
    output.push(n);
    if (output.length >= TETO_DA_LISTA) break;
  }
  return output;
}

export function podeSalvarEndereco(known: readonly string[], entered: string): boolean {
  const n = normalizarEndereco(entered);
  return n.length > 0 && n.length <= TETO_DE_ENDERECO && !enderecoJaConhecido(known, n);
}
