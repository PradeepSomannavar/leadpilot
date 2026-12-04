

import {
  CANONICAL_LOST_REASONS,
  CATEGORIAS_DE_PERDA,
  MAX_CARACTERES_DA_CATEGORIA_DE_PERDA,
  MAX_CATEGORIAS_DE_PERDA,
  categoriaPadraoDoMotivo,
} from "@/lib/schemas/leads";
import { pipelineConfigPatchSchema } from "@/lib/schemas/settings";
import { MOTIVO_DA_TRANSFERENCIA } from "@/lib/leads/motivo-da-perda";


export const OUTRO = "other";

const CANONICAL_ITEMS: readonly string[] = CANONICAL_LOST_REASONS;


const MAX_REASONS = 50;


export interface MotivoDePerdaCadastrado {

  valor: string;

  categoria?: string;
}


export function motivosComCategoriaDoFunil(settings: unknown): MotivoDePerdaCadastrado[] {
  const raw = (settings as { lost_reasons?: unknown } | null | undefined)?.lost_reasons;
  if (!Array.isArray(raw)) return [];

  const rule = pipelineConfigPatchSchema.shape.lost_reasons;
  const seenItems = new Set<string>();
  const cleanItems: MotivoDePerdaCadastrado[] = [];

  for (const item of raw) {
    const labelRaw = typeof item === "string" ? item : (item as { label?: unknown } | null)?.label;
    if (typeof labelRaw !== "string") continue;
    const text = labelRaw.trim();
    if (seenItems.has(text)) continue;

    const categoryRaw =
      typeof item === "object" && item !== null
        ? (item as { categoria?: unknown }).categoria
        : undefined;
    const category =
      typeof categoryRaw === "string" && categoryRaw.trim() ? categoryRaw.trim() : null;



    const labelOk = rule.safeParse([typeof item === "string" ? text : { label: text }]);
    if (!labelOk.success) continue;
    const categoryOk = category
      ? rule.safeParse([{ label: text, categoria: category }]).success
      : false;
    seenItems.add(text);


    cleanItems.push(
      category && categoryOk ? { valor: labelRaw, categoria: category } : { valor: labelRaw },
    );
  }

  return cleanItems.slice(0, MAX_REASONS);
}


export function motivosDoFunil(settings: unknown): string[] {
  return motivosComCategoriaDoFunil(settings).map((m) => m.valor);
}


export const SEM_CATEGORIA = "No category";


export function categoriasDeclaradasDoFunil(settings: unknown): string[] | null {
  const raw = (settings as { lost_reason_categories?: unknown } | null | undefined)
    ?.lost_reason_categories;
  if (!Array.isArray(raw)) return null;

  const seenItems = new Set<string>();
  const clean: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string") continue;
    const text = item.trim();
    if (!text || text.length > MAX_CARACTERES_DA_CATEGORIA_DE_PERDA) continue;
    if (seenItems.has(text)) continue;
    seenItems.add(text);
    if (clean.length >= MAX_CATEGORIAS_DE_PERDA) break;
    clean.push(text);
  }
  return clean;
}


export function categoriasUsadasPelosMotivos(settings: unknown): string[] {
  const seenItems = new Set<string>();
  for (const reason of motivosComCategoriaDoFunil(settings)) {
    if (reason.categoria) seenItems.add(reason.categoria);
  }
  return [...seenItems];
}


export function categoriasDoFunil(settings: unknown): string[] {
  const declared = categoriasDeclaradasDoFunil(settings) ?? [...CATEGORIAS_DE_PERDA];
  const seenItems = new Set<string>();
  const output: string[] = [];
  for (const category of [...declared, ...categoriasUsadasPelosMotivos(settings)]) {
    if (!category || seenItems.has(category)) continue;
    seenItems.add(category);
    output.push(category);
  }
  return output;
}


export function categoriasEditaveisDoFunil(settings: unknown): string[] {
  return categoriasDeclaradasDoFunil(settings) ?? categoriasDoFunil(settings);
}


export function rotulosDaCaixaDeMotivos(text: string): string[] {
  return text
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}




const EXCERPT_COMMON_MINIMUM = 3;


function largestExcerptCommon(a: string, b: string): number {
  if (!a || !b) return 0;
  let best = 0;


  let previous = new Array<number>(b.length + 1).fill(0);
  for (let i = 1; i <= a.length; i++) {
    const current = new Array<number>(b.length + 1).fill(0);
    for (let j = 1; j <= b.length; j++) {
      if (a[i - 1] === b[j - 1]) {
        const length = (previous[j - 1] ?? 0) + 1;
        current[j] = length;
        if (length > best) best = length;
      }
    }
    previous = current;
  }
  return best;
}
export function categoriasQueSobrevivemAoTexto(
  labelsPreviousItems: readonly string[],
  labelsNew: readonly string[],
  categories: Readonly<Record<string, string>>,
): Record<string, string> {
  const previousItems = labelsPreviousItems.map((r) => r.trim());
  const newLocal = labelsNew.map((r) => r.trim());
  const output: Record<string, string> = {};

  const categoryOf = (label: string): string | undefined => categories[label];



  if (previousItems.length === newLocal.length && previousItems.every((r, i) => r === newLocal[i])) {
    return { ...categories };
  }


  const n = previousItems.length;
  const m = newLocal.length;
  const lcs: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      lcs[i]![j] =
        previousItems[i] === newLocal[j]
          ? (lcs[i + 1]![j + 1] ?? 0) + 1
          : Math.max(lcs[i + 1]![j] ?? 0, lcs[i]![j + 1] ?? 0);
    }
  }
  const pairs: Array<{ antigo: number; novo: number }> = [];
  {
    let i = 0;
    let j = 0;
    while (i < n && j < m) {
      if (previousItems[i] === newLocal[j]) {
        pairs.push({ antigo: i, novo: j });
        i++;
        j++;
      } else if ((lcs[i + 1]![j] ?? 0) >= (lcs[i]![j + 1] ?? 0)) {
        i++;
      } else {
        j++;
      }
    }
  }


  const excerpts: Array<{ saida: number[]; entrada: number[] }> = [];
  {
    let oldPrevious = 0;
    let newPrevious = 0;
    const close = (oldUntil: number, newUntil: number) => {
      excerpts.push({
        saida: Array.from({ length: oldUntil - oldPrevious }, (_, k) => oldPrevious + k),
        entrada: Array.from({ length: newUntil - newPrevious }, (_, k) => newPrevious + k),
      });
    };
    for (const pair of pairs) {
      close(pair.antigo, pair.novo);
      oldPrevious = pair.antigo + 1;
      newPrevious = pair.novo + 1;
    }
    close(n, m);
  }

  for (const excerpt of excerpts) {
    if (excerpt.saida.length === excerpt.entrada.length) {
      excerpt.saida.forEach((indexOld, k) => {
        const newLabel = newLocal[excerpt.entrada[k]!];
        if (!newLabel || output[newLabel]) return;
        const inherited = categoryOf(previousItems[indexOld]!);
        if (inherited) output[newLabel] = inherited;
      });
      continue;
    }



    const candidates: Array<{ antigo: number; novo: number; nota: number }> = [];
    for (const old of excerpt.saida) {
      for (const newValue of excerpt.entrada) {
        const note = largestExcerptCommon(
          (previousItems[old] ?? "").toLowerCase(),
          (newLocal[newValue] ?? "").toLowerCase(),
        );
        if (note >= EXCERPT_COMMON_MINIMUM) candidates.push({ antigo: old, novo: newValue, nota: note });
      }
    }
    candidates.sort(
      (a, b) =>
        b.nota - a.nota ||
        Math.abs(a.antigo - a.novo) - Math.abs(b.antigo - b.novo) ||
        a.novo - b.novo,
    );
    const oldItemsUsedItems = new Set<number>();
    const newUsedItems = new Set<number>();
    for (const candidate of candidates) {
      if (oldItemsUsedItems.has(candidate.antigo) || newUsedItems.has(candidate.novo)) continue;
      oldItemsUsedItems.add(candidate.antigo);
      newUsedItems.add(candidate.novo);
      const newLabel = newLocal[candidate.novo];
      const inherited = categoryOf(previousItems[candidate.antigo] ?? "");
      if (newLabel && inherited && !output[newLabel]) output[newLabel] = inherited;
    }
  }



  for (const label of newLocal) {
    const inherited = categoryOf(label);
    if (inherited) output[label] = inherited;
  }

  return output;
}



export function motivosDaCategoria(pipelines: readonly { settings: unknown }[], category: string): string[] {
  const target = category.trim();
  if (!target) return [];
  const seenItems = new Set<string>();
  for (const pipeline of pipelines) {
    for (const reason of motivosComCategoriaDoFunil(pipeline.settings)) {
      if (reason.categoria === target) seenItems.add(reason.valor);
      else if (!reason.categoria && categoriaPadraoDoMotivo(reason.valor) === target) {
        seenItems.add(reason.valor);
      }
    }
  }
  for (const canonical of CANONICAL_LOST_REASONS) {
    if (categoriaPadraoDoMotivo(canonical) === target) seenItems.add(canonical);
  }
  return [...seenItems];
}

export function categoriaDoMotivo(value: string, settings: unknown): string | undefined {
  const target = value.trim();
  if (!target) return undefined;
  for (const reason of motivosComCategoriaDoFunil(settings)) {
    if (reason.categoria && reason.valor.trim() === target) return reason.categoria;
  }
  return categoriaPadraoDoMotivo(target);
}

export interface OpcaoDeMotivo {

  valor: string;

  doFunil: boolean;
}


export function opcoesDeMotivoDePerda(reasonsRegistered: readonly string[]): OpcaoDeMotivo[] {
  const ofPipeline = reasonsRegistered.length > 0;
  const base: string[] = (ofPipeline ? [...reasonsRegistered] : [...CANONICAL_ITEMS]).filter(
    (value) => value !== MOTIVO_DA_TRANSFERENCIA,
  );
  const options: OpcaoDeMotivo[] = base.map((value) => ({ valor: value, doFunil: ofPipeline }));
  if (!base.includes(OUTRO)) options.push({ valor: OUTRO, doFunil: false });
  return options;
}


export function motivoDePerdaAceito(value: string, reasonsRegistered: readonly string[]): boolean {
  const text = value.trim();
  if (!text) return false;
  return CANONICAL_ITEMS.includes(text) || reasonsRegistered.includes(text);
}
