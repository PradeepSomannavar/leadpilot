/** "AINDA HÁ ALGO POR SALVAR?" — a pergunta que libera o botão Publicar. */

/** Texto canônico de um valor: chaves ordenadas, nulos e ausentes descartados. */
export function textoEstavel(valor: unknown): string {
  return JSON.stringify(canonico(valor));
}

function canonico(valor: unknown): unknown {
  if (Array.isArray(valor)) return valor.map(canonico);
  if (valor === null || typeof valor !== "object") return valor;
  const entradas = Object.entries(valor as Record<string, unknown>)
    // `null` e `undefined` saem: "não informado" e "informado como vazio" são a
    // mesma intenção no que vai para o banco, e é justamente onde o servidor
    // completa o que a tela não mandou.
    .filter(([, v]) => v !== null && v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return Object.fromEntries(entradas.map(([chave, v]) => [chave, canonico(v)]));
}

/** `true` quando salvar não mudaria nada — o botão Publicar pode acender. */
export function mesmoRascunho(a: unknown, b: unknown): boolean {
  return textoEstavel(a) === textoEstavel(b);
}
