/** OS MOTIVOS DE PERDA QUE O FUNIL OFERECE — não os que o produto tem. */

import {
  CANONICAL_LOST_REASONS,
  CATEGORIAS_DE_PERDA,
  MAX_CARACTERES_DA_CATEGORIA_DE_PERDA,
  MAX_CATEGORIAS_DE_PERDA,
  categoriaPadraoDoMotivo,
} from "@/lib/schemas/leads";
import { pipelineConfigPatchSchema } from "@/lib/schemas/settings";
import { MOTIVO_DA_TRANSFERENCIA } from "@/lib/leads/motivo-da-perda";

/** O valor canônico de "outro": a saída de quem não acha o motivo na lista. */
export const OUTRO = "other";

const CANONICOS: readonly string[] = CANONICAL_LOST_REASONS;

/** O mesmo teto do PATCH (`.max(50)`): acima disso a tela não é lista, é rolagem. */
const MAX_MOTIVOS = 50;

/** Os motivos cadastrados neste funil, limpos e sem repetição. */
export interface MotivoDePerdaCadastrado {
  /** O que vai para `lost_reason`: o rótulo COMO ESTÁ NO BANCO (ver abaixo). */
  valor: string;
  /** A categoria que o funil deu a este motivo; ausente resolve no padrão. */
  categoria?: string;
}

/** Os motivos do funil COM a categoria (issue #1537). */
export function motivosComCategoriaDoFunil(settings: unknown): MotivoDePerdaCadastrado[] {
  const bruto = (settings as { lost_reasons?: unknown } | null | undefined)?.lost_reasons;
  if (!Array.isArray(bruto)) return [];

  const regra = pipelineConfigPatchSchema.shape.lost_reasons;
  const vistos = new Set<string>();
  const limpos: MotivoDePerdaCadastrado[] = [];

  for (const item of bruto) {
    const rotuloBruto = typeof item === "string" ? item : (item as { label?: unknown } | null)?.label;
    if (typeof rotuloBruto !== "string") continue;
    const texto = rotuloBruto.trim();
    if (vistos.has(texto)) continue;

    const categoriaBruta =
      typeof item === "object" && item !== null
        ? (item as { categoria?: unknown }).categoria
        : undefined;
    const categoria =
      typeof categoriaBruta === "string" && categoriaBruta.trim() ? categoriaBruta.trim() : null;

    // A régua do PATCH aplicada POR ITEM, de sempre. A categoria só entra se
    // ELA passar na régua:
    const rotuloOk = regra.safeParse([typeof item === "string" ? texto : { label: texto }]);
    if (!rotuloOk.success) continue;
    const categoriaOk = categoria
      ? regra.safeParse([{ label: texto, categoria }]).success
      : false;
    vistos.add(texto);
    // O texto COMO ESTÁ NO BANCO, não o aparado. O trigger compara por
    // IGUALDADE EXATA (`new.lost_reason = any(...)`, com o `label` extraído dos …
    limpos.push(
      categoria && categoriaOk ? { valor: rotuloBruto, categoria } : { valor: rotuloBruto },
    );
  }

  return limpos.slice(0, MAX_MOTIVOS);
}

/** Os rótulos do funil, na ordem cadastrada — o que as telas antigas querem. */
export function motivosDoFunil(settings: unknown): string[] {
  return motivosComCategoriaDoFunil(settings).map((m) => m.valor);
}

/** O rótulo do que NÃO tem categoria (#4437). */
export const SEM_CATEGORIA = "No category";

/**
 * As categorias que o FUNIL DECLAROU (`settings.lost_reason_categories`, #4437),
 * na ordem da tela — ou `null` quando ele nunca declarou nada.
 */
export function categoriasDeclaradasDoFunil(settings: unknown): string[] | null {
  const bruto = (settings as { lost_reason_categories?: unknown } | null | undefined)
    ?.lost_reason_categories;
  if (!Array.isArray(bruto)) return null;

  const vistos = new Set<string>();
  const limpas: string[] = [];
  for (const item of bruto) {
    if (typeof item !== "string") continue;
    const texto = item.trim();
    if (!texto || texto.length > MAX_CARACTERES_DA_CATEGORIA_DE_PERDA) continue;
    if (vistos.has(texto)) continue;
    vistos.add(texto);
    if (limpas.length >= MAX_CATEGORIAS_DE_PERDA) break;
    limpas.push(texto);
  }
  return limpas;
}

/**
 * As categorias que os motivos JÁ USAM — o vínculo gravado em
 * `lost_reasons[].categoria`.
 */
export function categoriasUsadasPelosMotivos(settings: unknown): string[] {
  const vistos = new Set<string>();
  for (const motivo of motivosComCategoriaDoFunil(settings)) {
    if (motivo.categoria) vistos.add(motivo.categoria);
  }
  return [...vistos];
}

/**
 * O catálogo EFETIVO de categorias do funil (#4437): o que a tela oferece no
 * menu de cada motivo, o que o filtro do quadro lista e o que o relatório …
 */
export function categoriasDoFunil(settings: unknown): string[] {
  const declaradas = categoriasDeclaradasDoFunil(settings) ?? [...CATEGORIAS_DE_PERDA];
  const vistos = new Set<string>();
  const saida: string[] = [];
  for (const categoria of [...declaradas, ...categoriasUsadasPelosMotivos(settings)]) {
    if (!categoria || vistos.has(categoria)) continue;
    vistos.add(categoria);
    saida.push(categoria);
  }
  return saida;
}

/**
 * A lista que a TELA de Funis edita (#4437): a declarada, ou — para o funil que
 * nunca declarou — o catálogo efetivo (fábrica + em uso).
 */
export function categoriasEditaveisDoFunil(settings: unknown): string[] {
  return categoriasDeclaradasDoFunil(settings) ?? categoriasDoFunil(settings);
}

/** Os rótulos de uma caixa de texto separada por vírgula, na ordem e sem vazios. */
export function rotulosDaCaixaDeMotivos(texto: string): string[] {
  return texto
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

/** CARREGA A CATEGORIA DE UM MOTIVO QUANDO O TEXTO DELE MUDA (#4437). */

/**
 * O trecho comum mínimo, em caracteres, para dois rótulos serem "o mesmo motivo
 * com outro nome" quando as contagens do trecho não batem.
 */
const TRECHO_COMUM_MINIMO = 3;

/** O maior trecho de texto comum entre dois rótulos — a nota do rename. */
function maiorTrechoComum(a: string, b: string): number {
  if (!a || !b) return 0;
  let melhor = 0;
  // `anterior`/`atual` são a coluna do DP: o comprimento do trecho comum que
  // TERMINA em cada posição de `b`.
  let anterior = new Array<number>(b.length + 1).fill(0);
  for (let i = 1; i <= a.length; i++) {
    const atual = new Array<number>(b.length + 1).fill(0);
    for (let j = 1; j <= b.length; j++) {
      if (a[i - 1] === b[j - 1]) {
        const comprimento = (anterior[j - 1] ?? 0) + 1;
        atual[j] = comprimento;
        if (comprimento > melhor) melhor = comprimento;
      }
    }
    anterior = atual;
  }
  return melhor;
}
export function categoriasQueSobrevivemAoTexto(
  rotulosAnteriores: readonly string[],
  rotulosNovos: readonly string[],
  categorias: Readonly<Record<string, string>>,
): Record<string, string> {
  const anteriores = rotulosAnteriores.map((r) => r.trim());
  const novos = rotulosNovos.map((r) => r.trim());
  const saida: Record<string, string> = {};

  const categoriaDe = (rotulo: string): string | undefined => categorias[rotulo];

  // Caminho mais comum e mais barato: a lista não mudou (só o texto da caixa em
  // volta dela) — devolve o mapa intacto, sem reconstruir nada.
  if (anteriores.length === novos.length && anteriores.every((r, i) => r === novos[i])) {
    return { ...categorias };
  }

  // LCS dos rótulos aparados: os que sobrevivem IGUAIS, na ordem.
  const n = anteriores.length;
  const m = novos.length;
  const lcs: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      lcs[i]![j] =
        anteriores[i] === novos[j]
          ? (lcs[i + 1]![j + 1] ?? 0) + 1
          : Math.max(lcs[i + 1]![j] ?? 0, lcs[i]![j + 1] ?? 0);
    }
  }
  const pares: Array<{ antigo: number; novo: number }> = [];
  {
    let i = 0;
    let j = 0;
    while (i < n && j < m) {
      if (anteriores[i] === novos[j]) {
        pares.push({ antigo: i, novo: j });
        i++;
        j++;
      } else if ((lcs[i + 1]![j] ?? 0) >= (lcs[i]![j + 1] ?? 0)) {
        i++;
      } else {
        j++;
      }
    }
  }

  // Os trechos ENTRE os pares: substituição 1:1 herda, contagem diferente não.
  const trechos: Array<{ saida: number[]; entrada: number[] }> = [];
  {
    let antigoAnterior = 0;
    let novoAnterior = 0;
    const fechar = (antigoAte: number, novoAte: number) => {
      trechos.push({
        saida: Array.from({ length: antigoAte - antigoAnterior }, (_, k) => antigoAnterior + k),
        entrada: Array.from({ length: novoAte - novoAnterior }, (_, k) => novoAnterior + k),
      });
    };
    for (const par of pares) {
      fechar(par.antigo, par.novo);
      antigoAnterior = par.antigo + 1;
      novoAnterior = par.novo + 1;
    }
    fechar(n, m);
  }

  for (const trecho of trechos) {
    if (trecho.saida.length === trecho.entrada.length) {
      trecho.saida.forEach((indiceVelho, k) => {
        const novoRotulo = novos[trecho.entrada[k]!];
        if (!novoRotulo || saida[novoRotulo]) return;
        const herdada = categoriaDe(anteriores[indiceVelho]!);
        if (herdada) saida[novoRotulo] = herdada;
      });
      continue;
    }

    // CONTAGEM DIFERENTE: apagar um motivo e renomear outro no MESMO evento
    // (colar a lista inteira na caixa) cai aqui, e parear por posição erraria o …
    const candidatos: Array<{ antigo: number; novo: number; nota: number }> = [];
    for (const antigo of trecho.saida) {
      for (const novo of trecho.entrada) {
        const nota = maiorTrechoComum(
          (anteriores[antigo] ?? "").toLowerCase(),
          (novos[novo] ?? "").toLowerCase(),
        );
        if (nota >= TRECHO_COMUM_MINIMO) candidatos.push({ antigo, novo, nota });
      }
    }
    candidatos.sort(
      (a, b) =>
        b.nota - a.nota ||
        Math.abs(a.antigo - a.novo) - Math.abs(b.antigo - b.novo) ||
        a.novo - b.novo,
    );
    const antigosUsados = new Set<number>();
    const novosUsados = new Set<number>();
    for (const candidato of candidatos) {
      if (antigosUsados.has(candidato.antigo) || novosUsados.has(candidato.novo)) continue;
      antigosUsados.add(candidato.antigo);
      novosUsados.add(candidato.novo);
      const novoRotulo = novos[candidato.novo];
      const herdada = categoriaDe(anteriores[candidato.antigo] ?? "");
      if (novoRotulo && herdada && !saida[novoRotulo]) saida[novoRotulo] = herdada;
    }
  }

  // RÓTULO IGUAL mantém o vínculo, mesmo tendo mudado de posição — reordenar a
  // caixa não é renomear.
  for (const rotulo of novos) {
    const herdada = categoriaDe(rotulo);
    if (herdada) saida[rotulo] = herdada;
  }

  return saida;
}

/**
 * A categoria DESTE motivo para ESTE funil (issue #1537) — a pergunta que o
 * filtro do quadro e o relatório "Perdas" fazem antes de agrupar.
 */
/** Os motivos que ESTA categoria alcança, dados os `settings` dos funis (issue #1537). */
export function motivosDaCategoria(funis: readonly { settings: unknown }[], categoria: string): string[] {
  const alvo = categoria.trim();
  if (!alvo) return [];
  const vistos = new Set<string>();
  for (const funil of funis) {
    for (const motivo of motivosComCategoriaDoFunil(funil.settings)) {
      if (motivo.categoria === alvo) vistos.add(motivo.valor);
      else if (!motivo.categoria && categoriaPadraoDoMotivo(motivo.valor) === alvo) {
        vistos.add(motivo.valor);
      }
    }
  }
  for (const canonico of CANONICAL_LOST_REASONS) {
    if (categoriaPadraoDoMotivo(canonico) === alvo) vistos.add(canonico);
  }
  return [...vistos];
}

export function categoriaDoMotivo(valor: string, settings: unknown): string | undefined {
  const alvo = valor.trim();
  if (!alvo) return undefined;
  for (const motivo of motivosComCategoriaDoFunil(settings)) {
    if (motivo.categoria && motivo.valor.trim() === alvo) return motivo.categoria;
  }
  return categoriaPadraoDoMotivo(alvo);
}

export interface OpcaoDeMotivo {
  /** O que vai para `lost_reason` se esta opção for a escolhida. */
  valor: string;
  /**
   * `true` quando o motivo veio do funil: aí o rótulo é o texto que o operador
   * escreveu, mostrado como veio (dado, não interface — traduzir seria errado).
   */
  doFunil: boolean;
}

/** As opções que a janela de perder mostra. */
export function opcoesDeMotivoDePerda(motivosCadastrados: readonly string[]): OpcaoDeMotivo[] {
  const doFunil = motivosCadastrados.length > 0;
  const base: string[] = (doFunil ? [...motivosCadastrados] : [...CANONICOS]).filter(
    (valor) => valor !== MOTIVO_DA_TRANSFERENCIA,
  );
  const opcoes: OpcaoDeMotivo[] = base.map((valor) => ({ valor, doFunil }));
  if (!base.includes(OUTRO)) opcoes.push({ valor: OUTRO, doFunil: false });
  return opcoes;
}

/** Este valor passa pelo trigger? */
export function motivoDePerdaAceito(valor: string, motivosCadastrados: readonly string[]): boolean {
  const texto = valor.trim();
  if (!texto) return false;
  return CANONICOS.includes(texto) || motivosCadastrados.includes(texto);
}
