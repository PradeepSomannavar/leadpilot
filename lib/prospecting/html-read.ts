
function positions(text: string, defaultLocal: RegExp): number[] {
  return Array.from(text.matchAll(defaultLocal), (m) => m.index);
}

function indexSince(sorted: number[], x: number): number {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const middle = (lo + hi) >> 1;
    if (sorted[middle]! < x) lo = middle + 1;
    else hi = middle;
  }
  return lo;
}

function firstSince(sortedLocal: number[], x: number): number {
  const i = indexSince(sortedLocal, x);
  return i < sortedLocal.length ? sortedLocal[i]! : -1;
}

/** Same as `texto.replace(/<[^>]+>/g, " ")`. */
export function withoutTags(textLocal: string): string {
  const end = textLocal.lastIndexOf(">") + 1;
  return textLocal.slice(0, end).replace(/<[^>]+>/g, " ") + textLocal.slice(end);
}

const OPENING_OF_BLOCK = /<(script|style|noscript)/gi;
const CLOSING_OF_BLOCK: Record<string, RegExp> = {
  script: /<\/script>/gi,
  style: /<\/style>/gi,
  noscript: /<\/noscript>/gi,
};

/** Same as `html.replace(/<(script|style|noscript)[^>]*>.*?<\/\1>/gis, " ")`. */
export function withoutScriptBlocks(html: string): string {
  let output = "";
  let copiedUntil = 0;
  let search = 0;
  let nextGt = -1;
  const withoutClosing = new Set<string>();
  for (;;) {
    OPENING_OF_BLOCK.lastIndex = search;
    const opening = OPENING_OF_BLOCK.exec(html);
    if (!opening) break;
    const name = opening[1]!.toLowerCase();
    const afterOfName = opening.index + opening[0].length;
    if (nextGt < afterOfName) nextGt = html.indexOf(">", afterOfName);
    if (nextGt === -1) break;
    const closing = CLOSING_OF_BLOCK[name]!;
    closing.lastIndex = nextGt + 1;
    const endLocal = withoutClosing.has(name) ? null : closing.exec(html);
    if (!endLocal) {
      withoutClosing.add(name);
      search = opening.index + 1;
      continue;
    }
    output += html.slice(copiedUntil, opening.index) + " ";
    copiedUntil = search = endLocal.index + endLocal[0].length;
  }
  return output + html.slice(copiedUntil);
}

export function titleContent(html: string): string | null {
  const openingLocal = /<title/i.exec(html);
  if (!openingLocal) return null;
  const gt = html.indexOf(">", openingLocal.index + 6);
  if (gt === -1) return null;
  const closingLocal = /<\/title>/gi;
  closingLocal.lastIndex = gt + 1;
  const endLocal2 = closingLocal.exec(html);
  return endLocal2 ? html.slice(gt + 1, endLocal2.index) : null;
}

export function h1h2Contents(html: string): string[] {
  const openingLocal2 = /<h[12]/gi;
  const closingLocal2 = /<\/h[12]>/gi;
  const outputLocal: string[] = [];
  let searchLocal = 0;
  for (;;) {
    openingLocal2.lastIndex = searchLocal;
    const a = openingLocal2.exec(html);
    if (!a) break;
    const gt = html.indexOf(">", a.index + 3);
    if (gt === -1) break;
    closingLocal2.lastIndex = gt + 1;
    const f = closingLocal2.exec(html);
    if (!f) break;
    outputLocal.push(html.slice(gt + 1, f.index));
    searchLocal = f.index + f[0].length;
  }
  return outputLocal;
}

function regions(html: string, openingLocal3: RegExp, gts: number[]): Array<[number, number]> {
  const outputLocal2: Array<[number, number]> = [];
  let endPrevious = 0;
  for (const start of positions(html, openingLocal3)) {
    if (start < endPrevious) continue;
    const gt = firstSince(gts, start + 5);
    endPrevious = gt === -1 ? html.length : gt;
    outputLocal2.push([start, endPrevious]);
  }
  return outputLocal2;
}

const SIZE_NAME = 18;
const SIZE_CONTENT = 9;
const AFTER_OF_OPENING = 6;

interface Meta {
  html: string;
  regioes: Array<[number, number]>;
  nomes: number[];
  conteudos: number[];
  aspas: number[];
  gts: number[];
}

function readMeta(html: string): Meta {
  const gts = positions(html, />/g);
  return {
    html,
    regioes: regions(html, /<meta/gi, gts),
    nomes: positions(html, /name=["']description["']/gi),
    conteudos: positions(html, /content=["']/gi),
    aspas: positions(html, /["']/g),
    gts,
  };
}

function contentsAfterOfName(meta: Meta, startLocal: number, endLocal3: number): [number, number] | null {
  const nameLocal = firstSince(meta.nomes, startLocal + AFTER_OF_OPENING);
  if (nameLocal === -1 || nameLocal >= endLocal3) return null;
  return [indexSince(meta.conteudos, nameLocal + SIZE_NAME + 1), indexSince(meta.conteudos, endLocal3)];
}

/** Same as `/<meta[^>]+name=["']description["'][^>]+content=["'](.*?)["']/is.exec(html)?.[1]`. */
export function descriptionWithNameFirst(html: string): string | null {
  const meta = readMeta(html);
  const lastQuote = meta.aspas.length > 0 ? meta.aspas[meta.aspas.length - 1]! : -1;
  for (const [startLocal2, endLocal4] of meta.regioes) {
    const banner = contentsAfterOfName(meta, startLocal2, endLocal4);
    if (!banner) continue;
    for (let i = banner[1] - 1; i >= banner[0]; i--) {
      const value = meta.conteudos[i]! + SIZE_CONTENT;
      if (value > lastQuote) continue;
      return html.slice(value, firstSince(meta.aspas, value));
    }
  }
  return null;
}

/** Same as `/<meta[^>]+content=["'](.*?)["'][^>]+name=["']description["']/is.exec(html)?.[1]`. */
export function descriptionWithContentFirst(html: string): string | null {
  const meta = readMeta(html);
  let quotesThatClose: number[] | null = null;
  for (const [startLocal3, endLocal5] of meta.regioes) {
    const of = indexSince(meta.conteudos, startLocal3 + AFTER_OF_OPENING);
    const until = indexSince(meta.conteudos, endLocal5);
    if (of >= until) continue;
    quotesThatClose ??= meta.aspas.filter((k) => {
      const nameLocal2 = firstSince(meta.nomes, k + 2);
      if (nameLocal2 === -1) return false;
      const gt = firstSince(meta.gts, k + 1);
      return gt === -1 || gt > nameLocal2;
    });
    for (let i = until - 1; i >= of; i--) {
      const valueLocal = meta.conteudos[i]! + SIZE_CONTENT;
      const closes = firstSince(quotesThatClose, valueLocal);
      if (closes !== -1) return html.slice(valueLocal, closes);
    }
  }
  return null;
}

export function hasLongDescription(html: string): boolean {
  const meta = readMeta(html);
  const endsOfRow = positions(html, /[\n\r\u2028\u2029]/g);
  for (const [startLocal4, endLocal6] of meta.regioes) {
    const bannerLocal = contentsAfterOfName(meta, startLocal4, endLocal6);
    if (!bannerLocal) continue;
    for (let i = bannerLocal[0]; i < bannerLocal[1]; i++) {
      const valueLocal2 = meta.conteudos[i]! + SIZE_CONTENT;
      const quote = firstSince(meta.aspas, valueLocal2 + 30);
      if (quote === -1) continue;
      const endOfRow = firstSince(endsOfRow, valueLocal2);
      if (endOfRow === -1 || quote < endOfRow) return true;
    }
  }
  return false;
}

/** Same as `/<link[^>]+href=["']http:\/\//i.test(html)`. */
export function hasLinkWithHttpHref(html: string): boolean {
  const hrefs = positions(html, /href=["']http:\/\//gi);
  if (hrefs.length === 0) return false;
  const gts = positions(html, />/g);
  return regions(html, /<link/gi, gts).some(([startLocal5, endLocal7]) => {
    const href = firstSince(hrefs, startLocal5 + AFTER_OF_OPENING);
    return href !== -1 && href < endLocal7;
  });
}
