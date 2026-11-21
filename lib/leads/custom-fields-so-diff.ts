/** Só as chaves de `custom_fields` que a pessoa realmente alterou (issue #2132). */
export function soChavesAlteradas(
  carregado: Record<string, unknown> | null | undefined,
  atual: Record<string, unknown> | null | undefined,
): Record<string, unknown> {
  const antes = carregado ?? {};
  const agora = atual ?? {};
  const saida: Record<string, unknown> = {};
  for (const chave of Object.keys(agora)) {
    const valor = agora[chave];
    if (igual(antes[chave], valor)) continue;
    // `undefined` não sobrevive ao JSON: sairia do payload sem nunca chegar.
    // `null` é o "sem valor" do jsonb — a limpeza chega.
    saida[chave] = valor === undefined ? null : valor;
  }
  return saida;
}

/** `null` e `undefined` são o mesmo estado aqui: "não preenchido". */
function ausente(v: unknown): boolean {
  return v === null || v === undefined;
}

function ehObjeto(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/**
 * Igualdade profunda do que cabe num `custom_fields` (jsonb): escalares,
 * arrays (multiselect), objetos. Sem `JSON.stringify`:
 */
function igual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (ausente(a) && ausente(b)) return true;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((item, i) => igual(item, b[i]));
  }
  if (ehObjeto(a) && ehObjeto(b)) {
    const chaves = Object.keys(a);
    if (chaves.length !== Object.keys(b).length) return false;
    return chaves.every((k) => k in b && igual(a[k], b[k]));
  }
  return false;
}
