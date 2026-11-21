/** Menção de atendente em nota interna (#2372). */

/** O que o autocompletar escolheu: id de quem foi clicado + como escrever o nome. */
export interface MencaoEscolhida {
  id: string;
  nome: string;
  /** Onde o `@` desta escolha está no campo, no momento em que foi escrito. */
  inicio?: number;
}

/** O token, inteiro, em um lugar só. */
const RE_MENCAO = /@\[([^\]\n]{1,120})\]\(mencao:([^()\s]{1,64})\)/g;

/** O texto que a nota GRAVA quando alguém foi escolhido na lista. */
export function montarMencao(mencao: MencaoEscolhida): string {
  return `@[${mencao.nome.trim()}](mencao:${mencao.id})`;
}

/** Ids estruturais do corpo, em minúsculas e sem repetir. */
export function idsDeMencaoEstrutural(body: string): string[] {
  const ids = new Set<string>();
  // matchAll CLONA a regex (spec) — o lastIndex compartilhado não vira bug
  // de "às vezes casa, às vezes não" entre um corpo e outro.
  for (const trecho of body.matchAll(RE_MENCAO)) {
    const id = trecho[2];
    if (id) ids.add(id.toLowerCase());
  }
  return [...ids];
}

/** O corpo como a TELA deve mostrar: `@[Ana Lima](mencao:2f9c…)` → `@Ana Lima`. */
export function textoLegivelDeMencao(body: string): string {
  return body.replace(RE_MENCAO, (_token, nome: string) => `@${nome}`);
}

/** Um pedaço do corpo, com a menção já separada — o que o NoteCard renderiza. */
export interface ParteDoCorpo {
  texto: string;
  mencao: MencaoEscolhida | null;
}

/** O corpo partido em trechos de texto e menções, na ordem original: */
export function partesDoCorpo(body: string): ParteDoCorpo[] {
  const partes: ParteDoCorpo[] = [];
  let cursor = 0;
  for (const trecho of body.matchAll(RE_MENCAO)) {
    const inicio = trecho.index ?? 0;
    if (inicio > cursor) partes.push({ texto: body.slice(cursor, inicio), mencao: null });
    partes.push({
      texto: "",
      mencao: { id: trecho[2] ?? "", nome: trecho[1] ?? "" },
    });
    cursor = inicio + trecho[0].length;
  }
  if (cursor < body.length) partes.push({ texto: body.slice(cursor), mencao: null });
  return partes;
}

/**
 * Grava no texto o que o autocompletar escolheu, trocando `@Ana Lima` (o que
 * a pessoa VÊ no campo) pelo token com o id (o que o banco precisa GRAVAR).
 */
export function embutirMencoes(texto: string, mencoes: readonly MencaoEscolhida[]): string {
  return aplicarMencoes(texto, mencoes).texto;
}

/** A troca de UMA ocorrência: o `@Nome` que estava em `[inicio, fim)`. */
interface Faixa {
  inicio: number;
  fim: number;
}

/** A poda e a gravação disputam as mesmas ocorrências, com o nome maior primeiro. */
function aplicarMencoes(texto: string, mencoes: readonly MencaoEscolhida[]) {
  const encontradas = new Set<MencaoEscolhida>();
  const ocupadas: Faixa[] = [];
  const trocas: Array<{ faixa: Faixa; token: string; mencao: MencaoEscolhida }> = [];

  // Nome mais longo primeiro: com "Ana" e "Ana Lima" escolhidas, "@Ana" casaria
  // dentro de "@Ana Lima" e o token da Ana cairia em cima da Ana Lima.
  const maisLongoPrimeiro = [...mencoes].sort((a, b) => {
    const porTamanho = b.nome.trim().length - a.nome.trim().length;
    if (porTamanho !== 0) return porTamanho;
    const ancoraA = a.inicio === undefined ? 1 : 0;
    const ancoraB = b.inicio === undefined ? 1 : 0;
    if (ancoraA !== ancoraB) return ancoraA - ancoraB;
    return (a.inicio ?? 0) - (b.inicio ?? 0);
  });

  for (const mencao of maisLongoPrimeiro) {
    const nome = mencao.nome.trim();
    if (!nome || !mencao.id.trim()) continue;
    const faixa = faixaDaEscolha(mencao, texto, ocupadas) ?? faixaDoRotulo(nome, texto, ocupadas);
    if (!faixa) continue; // apagou ou reescreveu o nome: deixa como está
    ocupadas.push(faixa);
    trocas.push({ faixa, token: montarMencao(mencao), mencao });
    encontradas.add(mencao);
  }

  let saida = texto;
  // Da direita para a esquerda: o que ainda não foi trocado fica antes do
  // cursor de cada troca, então nenhum índice usado abaixo se desloca.
  for (const troca of [...trocas].sort((a, b) => b.faixa.inicio - a.faixa.inicio)) {
    saida = saida.slice(0, troca.faixa.inicio) + troca.token + saida.slice(troca.faixa.fim);
  }
  return { texto: saida, encontradas };
}

/** A faixa do `@Nome` desta escolha, SE a posição guardada ainda bater com o texto. */
function faixaDaEscolha(
  mencao: MencaoEscolhida,
  texto: string,
  ocupadas: readonly Faixa[],
): Faixa | null {
  const inicio = mencao.inicio;
  const nome = mencao.nome.trim();
  if (inicio === undefined || !nome) return null;
  const fim = inicio + 1 + nome.length;
  if (!eMencaoEm(texto, inicio, nome)) return null;
  if (ocupadas.some((faixa) => inicio < faixa.fim && fim > faixa.inicio)) return null;
  return { inicio, fim };
}

/** A primeira ocorrência do rótulo que ainda não é de outra escolha. */
function faixaDoRotulo(nome: string, texto: string, ocupadas: readonly Faixa[]): Faixa | null {
  for (const trecho of texto.matchAll(regexDaMencao(nome, true))) {
    const inicio = trecho.index ?? 0;
    const fim = inicio + trecho[0].length;
    if (ocupadas.some((faixa) => inicio < faixa.fim && fim > faixa.inicio)) continue;
    return { inicio, fim };
  }
  return null;
}

/** A régua de "o `@Nome` está no texto?" — a MESMA do `embutirMencoes`. */
function regexDaMencao(nome: string, global = false): RegExp {
  return new RegExp(`@${escaparRegex(nome)}(?![\\p{L}\\p{N}])`, global ? "giu" : "iu");
}

/** Esta escolha ainda tem o nome dela no texto? */
export function mencaoAindaNoTexto(texto: string, mencao: MencaoEscolhida): boolean {
  const nome = mencao.nome.trim();
  if (!nome) return false;
  return regexDaMencao(nome).test(texto);
}

/** As escolhas que continuam valendo depois de uma edição do texto (#2463). */
export function podarMencoes(texto: string, mencoes: readonly MencaoEscolhida[]): MencaoEscolhida[] {
  const { encontradas } = aplicarMencoes(texto, mencoes);
  const restantes = mencoes.filter((mencao) => encontradas.has(mencao));
  // Mesma referência quando nada saiu: o chamador pode usar isto num `setState`
  // a cada tecla sem re-renderizar por nada.
  return restantes.length === mencoes.length ? (mencoes as MencaoEscolhida[]) : restantes;
}

/** A lista de escolhas depois de uma edição À MÃO do campo (#2463). */
export function podarMencoesDaEdicao(
  anterior: string,
  atual: string,
  mencoes: readonly MencaoEscolhida[],
): MencaoEscolhida[] {
  if (anterior === atual || mencoes.length === 0) return mencoes as MencaoEscolhida[];

  const mapa = mapaDaEdicao(anterior, atual);
  let mudou = false;
  const seguidas = mencoes.map((mencao) => {
    const inicio = mencao.inicio;
    if (inicio === undefined) return mencao;
    const nome = mencao.nome.trim();
    const deslocado = mapa.mapear(inicio, inicio + 1 + nome.length);
    // A posição deixou de valer: o `@Nome` não está mais onde estava, ou o
    // texto dali em diante já não é ele.
    if (deslocado === null || !eMencaoEm(atual, deslocado, nome)) {
      mudou = true;
      return { id: mencao.id, nome: mencao.nome };
    }
    if (deslocado === inicio) return mencao;
    mudou = true;
    return { ...mencao, inicio: deslocado };
  });

  const podadas = podarMencoes(atual, seguidas);
  return !mudou && podadas.length === mencoes.length ? (mencoes as MencaoEscolhida[]) : podadas;
}

/** O `@Nome` começa em `inicio` no texto? (Sem caixa: o nome é o que a tela mostra.) */
function eMencaoEm(texto: string, inicio: number, nome: string): boolean {
  if (inicio < 0) return false;
  const fim = inicio + 1 + nome.length;
  if (fim > texto.length) return false;
  if (texto.slice(inicio, fim).toLowerCase() !== `@${nome}`.toLowerCase()) return false;
  // A mesma fronteira do `regexDaMencao`: `@Ana Lima123` não é a Ana Lima.
  return !/[\p{L}\p{N}]/u.test(texto.charAt(fim));
}

interface MapaDaEdicao {
  /** Onde começa agora o trecho que começava em `inicio` — `null` se ele saiu. */
  mapear(inicio: number, fim: number): number | null;
}

/** Uma palavra do texto, com onde ela começa e termina. */
interface Palavra {
  texto: string;
  inicio: number;
  fim: number;
}

/** O deslocamento de uma edição, palavra a palavra. */
function mapaDaEdicao(anterior: string, atual: string): MapaDaEdicao {
  const faixa = faixaDaEdicao(anterior, atual);
  const delta = faixa.atualFim - faixa.anteriorFim;
  const palavrasAntes = palavrasDe(anterior.slice(faixa.inicio, faixa.anteriorFim), faixa.inicio);
  const palavrasDepois = palavrasDe(atual.slice(faixa.inicio, faixa.atualFim), faixa.inicio);
  const alinhadas = alinharPalavras(palavrasAntes, palavrasDepois);

  return {
    mapear(inicio, fim) {
      if (fim <= faixa.inicio) return inicio; // inteiro antes do que mudou
      if (inicio >= faixa.anteriorFim) return inicio + delta; // inteiro depois
      const palavra = palavrasAntes.find((p) => inicio >= p.inicio && inicio < p.fim);
      if (!palavra) return null; // o `@` caiu num espaço: a posição não aponta para nada
      const alvo = alinhadas[palavrasAntes.indexOf(palavra)];
      if (alvo === undefined || alvo < 0) return null;
      const destino = palavrasDepois[alvo]!;
      return destino.inicio + (inicio - palavra.inicio);
    },
  };
}

/** As palavras de um texto, com a posição de cada uma no texto INTEIRO. */
function palavrasDe(texto: string, base: number): Palavra[] {
  const palavras: Palavra[] = [];
  for (const achado of texto.matchAll(/\S+/g)) {
    const inicio = base + (achado.index ?? 0);
    palavras.push({ texto: achado[0], inicio, fim: inicio + achado[0].length });
  }
  return palavras;
}

/**
 * Para cada palavra do texto de antes, a palavra equivalente no de agora — a
 * MAIOR subsequência comum, a mesma ideia do `diff` (só que por palavra:
 */
function alinharPalavras(antes: readonly Palavra[], depois: readonly Palavra[]): number[] {
  const semPar = antes.map(() => -1);
  const n = antes.length;
  const m = depois.length;
  if (n === 0 || m === 0 || n > LIMITE_DE_ALINHAMENTO || m > LIMITE_DE_ALINHAMENTO) return semPar;

  const tabela: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      tabela[i]![j] =
        antes[i]!.texto === depois[j]!.texto
          ? tabela[i + 1]![j + 1]! + 1
          : Math.max(tabela[i + 1]![j]!, tabela[i]![j + 1]!);
    }
  }

  const par = semPar;
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (antes[i]!.texto === depois[j]!.texto) {
      par[i] = j;
      i += 1;
      j += 1;
    } else if (tabela[i + 1]![j]! >= tabela[i]![j + 1]!) {
      i += 1;
    } else {
      j += 1;
    }
  }
  return par;
}

/** Acima disso o alinhamento por palavra não roda por tecla (ver `alinharPalavras`). */
const LIMITE_DE_ALINHAMENTO = 400;

/** A faixa que a edição trocou: `anterior[inicio, anteriorFim)` → `atual[inicio, atualFim)`. */
function faixaDaEdicao(anterior: string, atual: string) {
  const menor = Math.min(anterior.length, atual.length);
  let prefixo = 0;
  while (prefixo < menor && anterior[prefixo] === atual[prefixo]) prefixo += 1;
  let sufixo = 0;
  while (
    sufixo < menor - prefixo &&
    anterior[anterior.length - 1 - sufixo] === atual[atual.length - 1 - sufixo]
  ) {
    sufixo += 1;
  }
  return { inicio: prefixo, anteriorFim: anterior.length - sufixo, atualFim: atual.length - sufixo };
}

/** Escapa o que seria metacaracter de regex no NOME DA PESSOA (ponto, parêntese…). */
function escaparRegex(texto: string): string {
  return texto.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Os tokens `@algo` do caminho textual legado, sem `@`, em minúsculas. */
export function tokensDeMencao(body: string): string[] {
  const hits = body.match(/@[\p{L}\p{N}._-]+/gu) ?? [];
  return hits.map((t) => t.slice(1).toLowerCase());
}

/** Este corpo atinge ESTE usuário? */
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
