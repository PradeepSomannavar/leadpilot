
import { z } from "zod";

import type { Intent, PromiseDeclaration } from "../declaration";
import {
  CHECKPOINT_INSTRUCTION,
  checkpointContentSchema,
  closeTurn,
  ClosingRejected,
  removeMeetingLink,
  type CheckpointContent,
} from "./checkpoint";

const STOPS = new Set(["que", "por", "para", "com", "uma", "uns", "dos", "das", "nos", "nas", "seu", "sua", "vou", "vai", "voce"]);

const withoutAccent = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

// ponytail: tokenização ingênua; o viés é igual nos dois braços e cancela na diferença
// sombra − controle. Teto: paráfrase sem palavra em comum conta como perda nos dois.
export function tokens(s: string): Set<string> {
  return new Set(withoutAccent(s).split(/[^\p{L}\p{N}]+/u).filter((t) => t.length >= 3 && !STOPS.has(t)));
}

function jaccardOfConjuntos(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let common = 0;
  for (const t of a) if (b.has(t)) common++;
  return common / (a.size + b.size - common);
}

export function jaccard(a: string, b: string): number {
  return jaccardOfConjuntos(tokens(a), tokens(b));
}

const ISO_8601 = /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})?)?$/;


export function instant(deadline: string | null): number | string | null {
  if (deadline === null) return null;
  const clean = deadline.trim();
  const ms = ISO_8601.test(clean) ? Date.parse(clean) : Number.NaN;
  return Number.isNaN(ms) ? withoutAccent(clean).replace(/\s+/g, " ") : Math.floor(ms / 60_000);
}

const sameInstant = (x: string | null, y: string | null) => {
  const a = instant(x);
  return a !== null && a === instant(y);
};


export function promiseScore(x: PromiseDeclaration, y: PromiseDeclaration): number | null {
  const j = jaccard(x.o_que, y.o_que);
  if (j >= 0.5) return j;
  if (!sameInstant(x.prazo, y.prazo)) return null;
  const withoutNumber = (s: string) => new Set([...tokens(s)].filter((t) => !/\d/.test(t)));
  const jWithoutNumber = jaccardOfConjuntos(withoutNumber(x.o_que), withoutNumber(y.o_que));
  return jWithoutNumber >= 0.3 ? jWithoutNumber : null;
}

export function intentScore(x: Intent, y: Intent): number | null {
  const j = jaccard(x.o_que, y.o_que);
  return j >= 0.5 ? j : null;
}


export function pair<T>(a: readonly T[], b: readonly T[], note: (x: T, y: T) => number | null): Array<[number, number]> {
  const candidates: Array<[number, number, number]> = [];
  a.forEach((x, i) =>
    b.forEach((y, j) => {
      const n = note(x, y);
      if (n !== null) candidates.push([n, i, j]);
    }),
  );
  candidates.sort((p, q) => q[0] - p[0]);
  const used = new Set<number>();
  const usedB = new Set<number>();
  const pares: Array<[number, number]> = [];
  for (const [, i, j] of candidates) {
    if (used.has(i) || usedB.has(j)) continue;
    used.add(i);
    usedB.add(j);
    pares.push([i, j]);
  }
  return pares;
}

const ENTITY =
  /(R\$\s?\d(?:[\d.,]*\d)?)|([\w.+-]+@[\w-]+(?:\.[\w-]+)+)|(\d{1,2}\/\d{1,2}(?:\/\d{2,4})?)|(\d(?:[\d.,]*\d)?)|((?<![\p{L}\p{N}])\p{Lu}\p{Ll}{2,})/gu;


export function entities(summary: string): Set<string> {
  return new Set([...summary.matchAll(ENTITY)].map((m) => m[0].replace(/\s+/g, "").toLowerCase()));
}

export interface PairMeasurement {
  promessas_atual: number;
  promessas_braco: number;
  promessas_em_comum: number;
  prazos_atual: number;
  prazos_em_comum: number;
  intencoes_atual: number;
  intencoes_braco: number;
  intencoes_em_comum: number;
  nada_atual: boolean | null;
  nada_braco: boolean | null;
  declaracao_ausente_atual: boolean;
  declaracao_ausente_braco: boolean;
  next_nulo_atual: boolean;
  next_nulo_braco: boolean;
  entidades_anteriores: number;
  retidas_atual: number;
  retidas_braco: number;
  similaridade_resumo: number;
}


export function measurePair(current: CheckpointContent, other: CheckpointContent, previous: CheckpointContent | null): PairMeasurement {
  const pa = current.declaracao?.promessas ?? [];
  const pb = other.declaracao?.promessas ?? [];
  const ai = current.declaracao?.intencoes ?? [];
  const ib = other.declaracao?.intencoes ?? [];
  const pairsOfPromise = pair(pa, pb, promiseScore);
  const before = entities(previous?.rolling_summary ?? "");
  const retained = (c: CheckpointContent) => {
    const now = entities(c.rolling_summary);
    return [...before].filter((e) => now.has(e)).length;
  };
  return {
    promessas_atual: pa.length,
    promessas_braco: pb.length,
    promessas_em_comum: pairsOfPromise.length,
    prazos_atual: pa.filter((p) => p.prazo !== null).length,
    prazos_em_comum: pairsOfPromise.filter(([i, j]) => sameInstant(pa[i]?.prazo ?? null, pb[j]?.prazo ?? null)).length,
    intencoes_atual: ai.length,
    intencoes_braco: ib.length,
    intencoes_em_comum: pair(ai, ib, intentScore).length,
    nada_atual: current.declaracao?.nada_a_declarar ?? null,
    nada_braco: other.declaracao?.nada_a_declarar ?? null,
    declaracao_ausente_atual: current.declaracao === undefined,
    declaracao_ausente_braco: other.declaracao === undefined,
    next_nulo_atual: current.next_action === null,
    next_nulo_braco: other.next_action === null,
    entidades_anteriores: before.size,
    retidas_atual: retained(current),
    retidas_braco: retained(other),
    similaridade_resumo: jaccard(current.rolling_summary, other.rolling_summary),
  };
}

export interface Noninferiority {
  n: number;
  delta: number;
  limite_inferior: number;
}


export function noninferiority(pares: ReadonlyArray<{ n: number; braco: number; controle: number }>): Noninferiority | null {
  const n = pares.reduce((s, p) => s + p.n, 0);
  if (n === 0) return null;
  const delta = pares.reduce((s, p) => s + p.braco - p.controle, 0) / n;
  const variance = pares.reduce((s, p) => s + (p.braco - p.controle - delta * p.n) ** 2, 0);
  return { n, delta, limite_inferior: delta - (1.96 * Math.sqrt(variance)) / n };
}

const messageSchema = z.object({ role: z.enum(["user", "assistant"]), content: z.string() });
export type ClosingMessage = z.infer<typeof messageSchema>;


export const corpusSchema = z.array(
  z.object({
    id: z.string().min(1),
    system: z.string(),
    mensagens: z.array(messageSchema).min(1),
    anterior: checkpointContentSchema.nullable().default(null),
  }),
);
export type CorpusConversation = z.infer<typeof corpusSchema>[number];

/**
 * O teto de saída de cada chamada da avaliação: o `TETO_DE_SAIDA_PADRAO` do seam
 * (organização sem `maxOutputTokens`).
 */
export const EVALUATION_OUTPUT_CAP = 4096;

export type ClosingFormat = "ok" | "corrigido" | "recusado" | "falhou";
export type Call = (model: string, system: string, messages: ClosingMessage[]) => Promise<{ text: string }>;

export interface ConversationEvaluation {
  conversa: string;
  atual: { modelo: string; formato: ClosingFormat };
  bracos: Array<{ braco: "controle" | "sombra"; modelo: string; formato: ClosingFormat; medida: PairMeasurement | null }>;
}


async function closeInModel(c: CorpusConversation, modelLocal: string, call: Call) {
  try {
    const r = await closeTurn({
      pedir: (extra) => call(modelLocal, c.system, [...c.mensagens, { role: "user", content: CHECKPOINT_INSTRUCTION }, ...extra]),
      ajustar: removeMeetingLink,
    });
    return { formato: (r.corrigido ? "corrigido" : "ok") as ClosingFormat, content: r.content };
  } catch (err) {

    return { formato: (err instanceof ClosingRejected ? "recusado" : "falhou") as ClosingFormat, content: null };
  }
}

export async function evaluateConversation(
  c: CorpusConversation,
  callLocal: Call,
  models: { agente: string; economico: string },
): Promise<ConversationEvaluation> {
  const currentLocal = await closeInModel(c, models.agente, callLocal);
  const result: ConversationEvaluation = { conversa: c.id, atual: { modelo: models.agente, formato: currentLocal.formato }, bracos: [] };
  if (currentLocal.content === null) return result;
  for (const [branch, modelLocal2] of [["controle", models.agente], ["sombra", models.economico]] as const) {
    const r = await closeInModel(c, modelLocal2, callLocal);
    result.bracos.push({ braco: branch, modelo: modelLocal2, formato: r.formato, medida: r.content === null ? null : measurePair(currentLocal.content, r.content, c.anterior) });
  }
  return result;
}

type Contagem = { [K in keyof PairMeasurement]: PairMeasurement[K] extends number ? K : never }[keyof PairMeasurement];

const countFormats = (fs: ClosingFormat[]) => ({
  ok: fs.filter((f) => f === "ok").length,
  corrigido: fs.filter((f) => f === "corrigido").length,
  recusado: fs.filter((f) => f === "recusado").length,
  falhou: fs.filter((f) => f === "falhou").length,
});


export function summarize(evaluations: readonly ConversationEvaluation[]) {
  const ofBranch = (a: ConversationEvaluation, b: "controle" | "sombra") => a.bracos.find((x) => x.braco === b);
  const pares = evaluations.flatMap((a) => {
    const s = ofBranch(a, "sombra")?.medida;
    const c = ofBranch(a, "controle")?.medida;
    return s && c ? [{ s, c }] : [];
  });
  const metric = (n: Contagem, commonLocal: Contagem) =>
    noninferiority(pares.map(({ s, c }) => ({ n: s[n], braco: s[commonLocal], controle: c[commonLocal] })));
  return {
    conversas: evaluations.length,
    pares_validos: pares.length,
    formato: {
      atual: countFormats(evaluations.map((a) => a.atual.formato)),
      controle: countFormats(evaluations.flatMap((a) => ofBranch(a, "controle")?.formato ?? [])),
      sombra: countFormats(evaluations.flatMap((a) => ofBranch(a, "sombra")?.formato ?? [])),
    },
    promessas: metric("promessas_atual", "promessas_em_comum"),
    prazos: metric("prazos_atual", "prazos_em_comum"),
    intencoes: metric("intencoes_atual", "intencoes_em_comum"),
    retencao: metric("entidades_anteriores", "retidas_braco"),
  };
}
