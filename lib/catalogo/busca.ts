/** ACHAR O PRODUTO QUE O CLIENTE DESCREVEU — e não o parecido. */

/** Sem `unaccent` no banco: a normalização de acento é nossa, e é a mesma dos dois lados. */
export function normalizar(texto: string): string {
  return texto
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Palavras que não distinguem produto nenhum e só atrapalham a nota. */
const RUIDO = new Set(["de", "do", "da", "com", "para", "por", "the", "e", "o", "a", "um", "uma"]);

export interface TokensDaBusca {
  /** Tokens difusos — casam por prefixo/semelhança. */
  palavras: string[];
  /** Tokens exatos — filtram, não pontuam. */
  numeros: string[];
}

export function tokenizar(consulta: string): TokensDaBusca {
  const palavras: string[] = [];
  const numeros: string[] = [];
  for (const t of normalizar(consulta).split(" ")) {
    if (t === "" || RUIDO.has(t)) continue;
    // "256gb" é número com unidade colada: o número é a identidade.
    const comUnidade = /^(\d+)([a-z]{1,4})?$/.exec(t);
    if (comUnidade?.[1] !== undefined) numeros.push(comUnidade[1]);
    else palavras.push(t);
  }
  return { palavras, numeros };
}

/** O número aparece neste texto como NÚMERO? */
function temONumero(alvoNormalizado: string, numero: string): boolean {
  return new RegExp(`(^|\\s)${numero}([a-z]{1,4})?($|\\s)`).test(alvoNormalizado);
}

export interface ProdutoBuscavel {
  nome: string;
  codigo: string;
  marca?: string | null;
  categoria?: string | null;
  /** Quem pede "256GB" acha o produto cujo nome não repete a capacidade. */
  capacidade?: string | null;
}

/** Nota de 0 a 1 — ou `null` quando o produto é ELIMINADO. */
export function pontuar(produto: ProdutoBuscavel, tokens: TokensDaBusca): number | null {
  const alvo = normalizar(
    [
      produto.nome,
      produto.marca ?? "",
      produto.categoria ?? "",
      produto.capacidade ?? "",
      produto.codigo,
    ].join(" "),
  );

  // ── O FILTRO DURO ──────────────────────────────────────────────────────────
  for (const n of tokens.numeros) {
    if (!temONumero(alvo, n)) return null;
  }

  if (tokens.palavras.length === 0) {
    // Só números, e todos casaram: é um acerto legítimo ("256", "212").
    return tokens.numeros.length > 0 ? 1 : null;
  }

  const doAlvo = alvo.split(" ");
  let soma = 0;
  for (const p of tokens.palavras) {
    // A nota do token é a QUALIDADE do melhor casamento, não um sim/não. É o
    // que faz "ifone" preferir "iphone" a "fone":
    let melhor = 0;
    for (const t of doAlvo) {
      // ⚠️ A INICIAL VALE MAIS QUE A DISTÂNCIA, e isto foi medido:
      const mesmaInicial = t[0] === p[0];
      let nota = 0;
      if (t === p) nota = 1;
      // ⚠️ Prefixo exige ao menos TRÊS letras na palavra da consulta. Medido:
      // "me ve 5" devolvia um perfume porque "me" casa "Men" por prefixo com
      // nota 0.9 — enchimento de conversa virando produto. Duas letras não
      // identificam nada; a partir de três, "pro", "max" e "air" seguem
      // funcionando.
      else if (p.length >= 3 && (t.startsWith(p) || p.startsWith(t))) nota = 0.9;
      else if (p.length >= 4 && distanciaAte(p, t, 1)) nota = mesmaInicial ? 0.75 : 0.5;
      // Distância 2 só para palavra longa: é o caso de "ifone" × "iphone" (falta
      // uma letra E troca outra). Abaixo de 5 letras a tolerância vira ruído —
      // "mac" alcançaria "max", que é outro produto.
      else if (p.length >= 5 && distanciaAte(p, t, 2)) nota = mesmaInicial ? 0.6 : 0;
      if (nota > melhor) melhor = nota;
    }
    soma += melhor;
  }

  if (soma === 0) return null;
  return soma / tokens.palavras.length;
}

/** As duas palavras diferem por no máximo `teto` edições? */
function distanciaAte(a: string, b: string, teto: number): boolean {
  if (Math.abs(a.length - b.length) > teto) return false;
  // Levenshtein com corte: para palavras desta ordem de grandeza a matriz é
  // barata, e o corte evita percorrer tudo quando já passou do teto.
  const anterior: number[] = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    const atual = [i];
    let menorNaLinha = i;
    for (let j = 1; j <= b.length; j += 1) {
      const custo = a[i - 1] === b[j - 1] ? 0 : 1;
      const v = Math.min(
        (atual[j - 1] ?? 0) + 1,
        (anterior[j] ?? 0) + 1,
        (anterior[j - 1] ?? 0) + custo,
      );
      atual.push(v);
      if (v < menorNaLinha) menorNaLinha = v;
    }
    if (menorNaLinha > teto) return false;
    for (let k = 0; k <= b.length; k += 1) anterior[k] = atual[k] ?? 0;
  }
  return (anterior[b.length] ?? teto + 1) <= teto;
}

export interface Achado<T> {
  produto: T;
  nota: number;
}

/** Ordena os candidatos pela nota, descartando os eliminados. */
/**
 * O NÚMERO QUE NÃO É ATRIBUTO NÃO PODE ZERAR A BUSCA — MAS TAMBÉM NÃO PODE
 * OFERECER A CAPACIDADE ERRADA EM SILÊNCIO.
 */
function numerosQueOCatalogoConhece<T extends ProdutoBuscavel>(
  produtos: readonly T[],
  numeros: readonly string[],
): Set<string> {
  const conhecidos = new Set<string>();
  if (numeros.length === 0) return conhecidos;

  for (const produto of produtos) {
    const alvo = normalizar(
      [
        produto.nome,
        produto.marca ?? "",
        produto.categoria ?? "",
        produto.capacidade ?? "",
        produto.codigo,
      ].join(" "),
    );
    for (const n of numeros) {
      if (!conhecidos.has(n) && temONumero(alvo, n)) conhecidos.add(n);
    }
    if (conhecidos.size === numeros.length) break;
  }
  return conhecidos;
}

function pontuarTodos<T extends ProdutoBuscavel>(
  produtos: readonly T[],
  tokens: TokensDaBusca,
): Achado<T>[] {
  const achados: Achado<T>[] = [];
  for (const produto of produtos) {
    const nota = pontuar(produto, tokens);
    if (nota !== null) achados.push({ produto, nota });
  }
  return achados.sort((a, b) => b.nota - a.nota || a.produto.nome.localeCompare(b.produto.nome));
}

export interface BuscaRelaxada<T> {
  achados: Achado<T>[];
  /** Números que a busca teve de ignorar para achar alguma coisa. Vazio = busca exata. */
  ignorados: string[];
}

/** A busca com o desfecho completo: o que achou e o que teve de ignorar. */
export function buscarComRelaxamento<T extends ProdutoBuscavel>(
  produtos: readonly T[],
  consulta: string,
): BuscaRelaxada<T> {
  const tokens = tokenizar(consulta);
  if (tokens.palavras.length === 0 && tokens.numeros.length === 0) {
    return { achados: [], ignorados: [] };
  }

  const exatos = pontuarTodos(produtos, tokens);
  if (exatos.length > 0 || tokens.numeros.length === 0) {
    return { achados: exatos, ignorados: [] };
  }

  // Vazio COM números na consulta: vale tentar de novo sem os que o catálogo
  // não conhece.
  const conhecidos = numerosQueOCatalogoConhece(produtos, tokens.numeros);
  const ignorados = tokens.numeros.filter((n) => !conhecidos.has(n));
  if (ignorados.length === 0) return { achados: exatos, ignorados: [] };

  const relaxados = pontuarTodos(produtos, {
    palavras: tokens.palavras,
    numeros: tokens.numeros.filter((n) => conhecidos.has(n)),
  });

  // Sem palavra nenhuma sobrando, "quero 2" viraria o catálogo inteiro.
  if (tokens.palavras.length === 0) return { achados: [], ignorados: [] };

  return { achados: relaxados, ignorados };
}

export function ordenarPorRelevancia<T extends ProdutoBuscavel>(
  produtos: readonly T[],
  consulta: string,
): Achado<T>[] {
  return buscarComRelaxamento(produtos, consulta).achados;
}
