


export function normalize(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}


const NOISE = new Set(["de", "do", "da", "com", "para", "por", "the", "e", "o", "a", "um", "uma"]);

export interface SearchTokens {

  palavras: string[];

  numeros: string[];
}

export function tokenize(query: string): SearchTokens {
  const words: string[] = [];
  const numbers: string[] = [];
  for (const t of normalize(query).split(" ")) {
    if (t === "" || NOISE.has(t)) continue;

    const withUnit = /^(\d+)([a-z]{1,4})?$/.exec(t);
    if (withUnit?.[1] !== undefined) numbers.push(withUnit[1]);
    else words.push(t);
  }
  return { palavras: words, numeros: numbers };
}


function hasNumber(targetNormalized: string, number: string): boolean {
  return new RegExp(`(^|\\s)${number}([a-z]{1,4})?($|\\s)`).test(targetNormalized);
}

export interface SearchableProduct {
  nome: string;
  codigo: string;
  marca?: string | null;
  categoria?: string | null;

  capacidade?: string | null;
}


export function score(product: SearchableProduct, tokens: SearchTokens): number | null {
  const target = normalize(
    [
      product.nome,
      product.marca ?? "",
      product.categoria ?? "",
      product.capacidade ?? "",
      product.codigo,
    ].join(" "),
  );


  for (const n of tokens.numeros) {
    if (!hasNumber(target, n)) return null;
  }

  if (tokens.palavras.length === 0) {

    return tokens.numeros.length > 0 ? 1 : null;
  }

  const ofTarget = target.split(" ");
  let sum = 0;
  for (const p of tokens.palavras) {


    let best = 0;
    for (const t of ofTarget) {

      const sameInitial = t[0] === p[0];
      let note = 0;
      if (t === p) note = 1;





      else if (p.length >= 3 && (t.startsWith(p) || p.startsWith(t))) note = 0.9;
      else if (p.length >= 4 && distanceUntil(p, t, 1)) note = sameInitial ? 0.75 : 0.5;



      else if (p.length >= 5 && distanceUntil(p, t, 2)) note = sameInitial ? 0.6 : 0;
      if (note > best) best = note;
    }
    sum += best;
  }

  if (sum === 0) return null;
  return sum / tokens.palavras.length;
}


function distanceUntil(a: string, b: string, limit: number): boolean {
  if (Math.abs(a.length - b.length) > limit) return false;


  const previous: number[] = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    const current = [i];
    let smallestInRow = i;
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      const v = Math.min(
        (current[j - 1] ?? 0) + 1,
        (previous[j] ?? 0) + 1,
        (previous[j - 1] ?? 0) + cost,
      );
      current.push(v);
      if (v < smallestInRow) smallestInRow = v;
    }
    if (smallestInRow > limit) return false;
    for (let k = 0; k <= b.length; k += 1) previous[k] = current[k] ?? 0;
  }
  return (previous[b.length] ?? limit + 1) <= limit;
}

export interface SearchMatch<T> {
  produto: T;
  nota: number;
}



function numbersKnownToCatalog<T extends SearchableProduct>(
  products: readonly T[],
  numbers: readonly string[],
): Set<string> {
  const known = new Set<string>();
  if (numbers.length === 0) return known;

  for (const product of products) {
    const target = normalize(
      [
        product.nome,
        product.marca ?? "",
        product.categoria ?? "",
        product.capacidade ?? "",
        product.codigo,
      ].join(" "),
    );
    for (const n of numbers) {
      if (!known.has(n) && hasNumber(target, n)) known.add(n);
    }
    if (known.size === numbers.length) break;
  }
  return known;
}

function scoreAll<T extends SearchableProduct>(
  products: readonly T[],
  tokens: SearchTokens,
): SearchMatch<T>[] {
  const found: SearchMatch<T>[] = [];
  for (const product of products) {
    const note = score(product, tokens);
    if (note !== null) found.push({ produto: product, nota: note });
  }
  return found.sort((a, b) => b.nota - a.nota || a.produto.nome.localeCompare(b.produto.nome));
}

export interface RelaxedSearch<T> {
  achados: SearchMatch<T>[];

  ignorados: string[];
}


export function searchWithRelaxation<T extends SearchableProduct>(
  products: readonly T[],
  query: string,
): RelaxedSearch<T> {
  const tokens = tokenize(query);
  if (tokens.palavras.length === 0 && tokens.numeros.length === 0) {
    return { achados: [], ignorados: [] };
  }

  const exact = scoreAll(products, tokens);
  if (exact.length > 0 || tokens.numeros.length === 0) {
    return { achados: exact, ignorados: [] };
  }



  const known = numbersKnownToCatalog(products, tokens.numeros);
  const ignored = tokens.numeros.filter((n) => !known.has(n));
  if (ignored.length === 0) return { achados: exact, ignorados: [] };

  const relaxed = scoreAll(products, {
    palavras: tokens.palavras,
    numeros: tokens.numeros.filter((n) => known.has(n)),
  });


  if (tokens.palavras.length === 0) return { achados: [], ignorados: [] };

  return { achados: relaxed, ignorados: ignored };
}

export function sortByRelevance<T extends SearchableProduct>(
  products: readonly T[],
  query: string,
): SearchMatch<T>[] {
  return searchWithRelaxation(products, query).achados;
}
