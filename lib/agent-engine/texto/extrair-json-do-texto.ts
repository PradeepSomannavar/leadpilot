/**
 * Extrai o PRIMEIRO objeto JSON válido do texto do modelo (ou o texto inteiro,
 * quando ele todo já é JSON).
 */
const NADA = Symbol("nao-achou-json");

function tentarParsear(texto: string): unknown | typeof NADA {
  const t = texto.trim();
  if (t === "") return NADA;
  try {
    return JSON.parse(t) as unknown;
  } catch {
    return NADA;
  }
}

/** Blocos `{…}` de nível superior da string, cientes de strings com escapes. */
function blocosDeNivelSuperior(texto: string): string[] {
  const blocos: string[] = [];
  let i = 0;
  const n = texto.length;
  while (i < n) {
    if (texto[i] !== "{") {
      i++;
      continue;
    }
    let aberto = 0;
    let emString = false;
    let escapado = false;
    let fechouFora = false;
    for (let j = i; j < n; j++) {
      const ch = texto[j];
      if (emString) {
        if (escapado) escapado = false;
        else if (ch === "\\") escapado = true;
        else if (ch === '"') emString = false;
        continue;
      }
      if (ch === '"') {
        emString = true;
        continue;
      }
      if (ch === "{") aberto++;
      else if (ch === "}") {
        aberto--;
        if (aberto === 0) {
          blocos.push(texto.slice(i, j + 1));
          i = j + 1;
          fechouFora = true;
          break;
        }
      }
    }
    // Não fechou até o fim — nada mais a extrair. Seguir do próximo caractere
    // devolveria um objeto INTERNO de uma saída truncada (o schema do checkpoint …
    if (!fechouFora) i = n;
  }
  return blocos;
}

/**
 * Primeiro JSON válido do texto, ou `null`. Determinístico (primeiro bloco que
 * parsear), tolerante a cerca de código, prosa e repetição. Nunca lança.
 */
export function extrairJsonDoTexto(texto: string): unknown | null {
  // Caminho feliz: o texto inteiro É o JSON.
  const inteiro = tentarParsear(texto);
  if (inteiro !== NADA) return inteiro;

  // Degradação: varre por blocos top-level e devolve o primeiro que parsear.
  for (const bloco of blocosDeNivelSuperior(texto)) {
    const valor = tentarParsear(bloco);
    if (valor !== NADA) return valor;
  }
  return null;
}
/** Primeiro OBJETO JSON do texto, ou `null` — o que todo leitor de veredito quer. */
export function extrairObjetoJsonDoTexto(texto: string): Record<string, unknown> | null {
  const valor = extrairJsonDoTexto(texto);
  if (ehObjeto(valor)) return valor;
  for (const bloco of blocosDeNivelSuperior(texto)) {
    const v = tentarParsear(bloco);
    if (ehObjeto(v)) return v;
  }
  return null;
}

function ehObjeto(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}
