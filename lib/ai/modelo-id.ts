/** As formas em que o id de um modelo chega — e a forma canônica de cada uma. */

/**
 * Gera os ids canônicos a tentar contra a tabela, do mais específico para o
 * generalista — o match nunca escolhe um generalista quando o exato existe.
 */
export function normalizarModeloId(model: string): string[] {
  // `:free`, `:beta`, `:beta:free` — o OpenRouter anexa variantes ao id.
  const comPrefixo = (model.split(":")[0] ?? "").trim();
  const nome = comPrefixo.includes("/")
    ? comPrefixo.slice(comPrefixo.indexOf("/") + 1)
    : comPrefixo;

  const candidatos: string[] = [];
  const ordem = [
    model.trim(), // como veio, com o sufixo — o exato vence
    comPrefixo, // só com o sufixo recortado
    comPrefixo.replace(/\./g, "-"), // grafia do catálogo com hífen
    nome, // recorte do prefixo
    nome.replace(/\./g, "-"), // recorte do prefixo + hífen
  ];
  for (const c of ordem) {
    if (c && c.length > 0 && !candidatos.includes(c)) candidatos.push(c);
  }
  return candidatos;
}
