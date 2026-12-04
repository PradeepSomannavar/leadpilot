


export interface MencaoEscolhida {
  id: string;
  nome: string;

  inicio?: number;
}

/** O token, inteiro, em um lugar só. */
const RE_MENTION = /@\[([^\]\n]{1,120})\]\(mencao:([^()\s]{1,64})\)/g;


export function montarMencao(mention: MencaoEscolhida): string {
  return `@[${mention.nome.trim()}](mencao:${mention.id})`;
}


export function idsDeMencaoEstrutural(body: string): string[] {
  const ids = new Set<string>();


  for (const segment of body.matchAll(RE_MENTION)) {
    const id = segment[2];
    if (id) ids.add(id.toLowerCase());
  }
  return [...ids];
}


export function textoLegivelDeMencao(body: string): string {
  return body.replace(RE_MENTION, (_token, nameLocal: string) => `@${nameLocal}`);
}


export interface ParteDoCorpo {
  texto: string;
  mencao: MencaoEscolhida | null;
}


export function partesDoCorpo(body: string): ParteDoCorpo[] {
  const parts: ParteDoCorpo[] = [];
  let cursor = 0;
  for (const segment of body.matchAll(RE_MENTION)) {
    const start = segment.index ?? 0;
    if (start > cursor) parts.push({ texto: body.slice(cursor, start), mencao: null });
    parts.push({
      texto: "",
      mencao: { id: segment[2] ?? "", nome: segment[1] ?? "" },
    });
    cursor = start + segment[0].length;
  }
  if (cursor < body.length) parts.push({ texto: body.slice(cursor), mencao: null });
  return parts;
}

/**
 * Grava no texto o que o autocompletar escolheu, trocando `@Ana Lima` (o que
 * a pessoa VÊ no campo) pelo token com o id (o que o banco precisa GRAVAR).
 */
export function embutirMencoes(text: string, mentions: readonly MencaoEscolhida[]): string {
  return applyMentions(text, mentions).texto;
}


interface Range {
  inicio: number;
  fim: number;
}


function applyMentions(text: string, mentions: readonly MencaoEscolhida[]) {
  const found = new Set<MencaoEscolhida>();
  const occupied: Range[] = [];
  const changes: Array<{ faixa: Range; token: string; mencao: MencaoEscolhida }> = [];


  // dentro de "@Ana Lima" e o token da Ana cairia em cima da Ana Lima.
  const moreLongFirst = [...mentions].sort((a, b) => {
    const bySize = b.nome.trim().length - a.nome.trim().length;
    if (bySize !== 0) return bySize;
    const anchorA = a.inicio === undefined ? 1 : 0;
    const anchorB = b.inicio === undefined ? 1 : 0;
    if (anchorA !== anchorB) return anchorA - anchorB;
    return (a.inicio ?? 0) - (b.inicio ?? 0);
  });

  for (const mention of moreLongFirst) {
    const nameLocal = mention.nome.trim();
    if (!nameLocal || !mention.id.trim()) continue;
    const range = rangeOfChoice(mention, text, occupied) ?? rangeOfLabel(nameLocal, text, occupied);
    if (!range) continue;
    occupied.push(range);
    changes.push({ faixa: range, token: montarMencao(mention), mencao: mention });
    found.add(mention);
  }

  let output = text;


  for (const change of [...changes].sort((a, b) => b.faixa.inicio - a.faixa.inicio)) {
    output = output.slice(0, change.faixa.inicio) + change.token + output.slice(change.faixa.fim);
  }
  return { texto: output, encontradas: found };
}


function rangeOfChoice(
  mention: MencaoEscolhida,
  text: string,
  occupied: readonly Range[],
): Range | null {
  const start = mention.inicio;
  const nameLocal = mention.nome.trim();
  if (start === undefined || !nameLocal) return null;
  const end = start + 1 + nameLocal.length;
  if (!andMentionAt(text, start, nameLocal)) return null;
  if (occupied.some((range) => start < range.fim && end > range.inicio)) return null;
  return { inicio: start, fim: end };
}


function rangeOfLabel(nameLocal: string, text: string, occupied: readonly Range[]): Range | null {
  for (const segment of text.matchAll(regexOfMention(nameLocal, true))) {
    const start = segment.index ?? 0;
    const end = start + segment[0].length;
    if (occupied.some((range) => start < range.fim && end > range.inicio)) continue;
    return { inicio: start, fim: end };
  }
  return null;
}


function regexOfMention(nameLocal: string, global = false): RegExp {
  return new RegExp(`@${escapeRegex(nameLocal)}(?![\\p{L}\\p{N}])`, global ? "giu" : "iu");
}


export function mencaoAindaNoTexto(text: string, mention: MencaoEscolhida): boolean {
  const nameLocal = mention.nome.trim();
  if (!nameLocal) return false;
  return regexOfMention(nameLocal).test(text);
}


export function podarMencoes(text: string, mentions: readonly MencaoEscolhida[]): MencaoEscolhida[] {
  const { encontradas: found } = applyMentions(text, mentions);
  const remaining = mentions.filter((mention) => found.has(mention));


  return remaining.length === mentions.length ? (mentions as MencaoEscolhida[]) : remaining;
}


export function podarMencoesDaEdicao(
  previous: string,
  current: string,
  mentions: readonly MencaoEscolhida[],
): MencaoEscolhida[] {
  if (previous === current || mentions.length === 0) return mentions as MencaoEscolhida[];

  const map = mapOfEditing(previous, current);
  let changed = false;
  const consecutive = mentions.map((mention) => {
    const start = mention.inicio;
    if (start === undefined) return mention;
    const nameLocal = mention.nome.trim();
    const shifted = map.mapear(start, start + 1 + nameLocal.length);


    if (shifted === null || !andMentionAt(current, shifted, nameLocal)) {
      changed = true;
      return { id: mention.id, nome: mention.nome };
    }
    if (shifted === start) return mention;
    changed = true;
    return { ...mention, inicio: shifted };
  });

  const pruned = podarMencoes(current, consecutive);
  return !changed && pruned.length === mentions.length ? (mentions as MencaoEscolhida[]) : pruned;
}


function andMentionAt(text: string, start: number, nameLocal: string): boolean {
  if (start < 0) return false;
  const end = start + 1 + nameLocal.length;
  if (end > text.length) return false;
  if (text.slice(start, end).toLowerCase() !== `@${nameLocal}`.toLowerCase()) return false;

  return !/[\p{L}\p{N}]/u.test(text.charAt(end));
}

interface MapOfEditing {

  mapear(start: number, end: number): number | null;
}


interface Word {
  texto: string;
  inicio: number;
  fim: number;
}


function mapOfEditing(previous: string, current: string): MapOfEditing {
  const range = rangeOfEditing(previous, current);
  const delta = range.atualFim - range.anteriorFim;
  const wordsBefore = wordsOf(previous.slice(range.inicio, range.anteriorFim), range.inicio);
  const wordsAfter = wordsOf(current.slice(range.inicio, range.atualFim), range.inicio);
  const aligned = alignWords(wordsBefore, wordsAfter);

  return {
    mapear(start, end) {
      if (end <= range.inicio) return start;
      if (start >= range.anteriorFim) return start + delta;
      const word = wordsBefore.find((p) => start >= p.inicio && start < p.fim);
      if (!word) return null;
      const target = aligned[wordsBefore.indexOf(word)];
      if (target === undefined || target < 0) return null;
      const destination = wordsAfter[target]!;
      return destination.inicio + (start - word.inicio);
    },
  };
}


function wordsOf(text: string, base: number): Word[] {
  const words: Word[] = [];
  for (const foundLocal of text.matchAll(/\S+/g)) {
    const start = base + (foundLocal.index ?? 0);
    words.push({ texto: foundLocal[0], inicio: start, fim: start + foundLocal[0].length });
  }
  return words;
}


function alignWords(before: readonly Word[], after: readonly Word[]): number[] {
  const withoutPair = before.map(() => -1);
  const n = before.length;
  const m = after.length;
  if (n === 0 || m === 0 || n > LIMIT_OF_ALIGNMENT || m > LIMIT_OF_ALIGNMENT) return withoutPair;

  const table: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      table[i]![j] =
        before[i]!.texto === after[j]!.texto
          ? table[i + 1]![j + 1]! + 1
          : Math.max(table[i + 1]![j]!, table[i]![j + 1]!);
    }
  }

  const pair = withoutPair;
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (before[i]!.texto === after[j]!.texto) {
      pair[i] = j;
      i += 1;
      j += 1;
    } else if (table[i + 1]![j]! >= table[i]![j + 1]!) {
      i += 1;
    } else {
      j += 1;
    }
  }
  return pair;
}


const LIMIT_OF_ALIGNMENT = 400;


function rangeOfEditing(previous: string, current: string) {
  const smallest = Math.min(previous.length, current.length);
  let prefix = 0;
  while (prefix < smallest && previous[prefix] === current[prefix]) prefix += 1;
  let suffix = 0;
  while (
    suffix < smallest - prefix &&
    previous[previous.length - 1 - suffix] === current[current.length - 1 - suffix]
  ) {
    suffix += 1;
  }
  return { inicio: prefix, anteriorFim: previous.length - suffix, atualFim: current.length - suffix };
}


function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Os tokens `@algo` do caminho textual legado, sem `@`, em minúsculas. */
export function tokensDeMencao(body: string): string[] {
  const hits = body.match(/@[\p{L}\p{N}._-]+/gu) ?? [];
  return hits.map((t) => t.slice(1).toLowerCase());
}


export function mencaoAtingeUsuario(
  body: string,
  user: { id: string; email: string; full_name: string | null },
): boolean {
  const id = user.id.trim().toLowerCase();
  if (id && idsDeMencaoEstrutural(body).includes(id)) return true;

  const tokens = tokensDeMencao(body);
  if (tokens.length === 0) return false;
  if (tokens.includes(user.id.toLowerCase())) return true;
  const email = user.email.trim().toLowerCase();
  if (!email) return false;
  const local = email.split("@")[0] ?? "";
  if (tokens.includes(email) || (local && tokens.includes(local))) return true;
  const name = user.full_name?.trim().toLowerCase() ?? "";
  if (!name) return false;
  const first = name.split(/\s+/)[0] ?? "";
  const slug = name.replace(/\s+/g, "");
  return tokens.includes(first) || tokens.includes(slug);
}
