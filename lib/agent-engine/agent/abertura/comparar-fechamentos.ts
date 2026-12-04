
import { z } from "zod";

import type { Intencao, Promessa } from "../declaracao";
import {
  CHECKPOINT_INSTRUCTION,
  checkpointContentSchema,
  fecharOTurno,
  FechamentoRecusado,
  tirarLinkDaReuniao,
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


export function instante(deadline: string | null): number | string | null {
  if (deadline === null) return null;
  const clean = deadline.trim();
  const ms = ISO_8601.test(clean) ? Date.parse(clean) : Number.NaN;
  return Number.isNaN(ms) ? withoutAccent(clean).replace(/\s+/g, " ") : Math.floor(ms / 60_000);
}

const sameInstant = (x: string | null, y: string | null) => {
  const a = instante(x);
  return a !== null && a === instante(y);
};


export function notaDaPromessa(x: Promessa, y: Promessa): number | null {
  const j = jaccard(x.o_que, y.o_que);
  if (j >= 0.5) return j;
  if (!sameInstant(x.prazo, y.prazo)) return null;
  const withoutNumber = (s: string) => new Set([...tokens(s)].filter((t) => !/\d/.test(t)));
  const jWithoutNumber = jaccardOfConjuntos(withoutNumber(x.o_que), withoutNumber(y.o_que));
  return jWithoutNumber >= 0.3 ? jWithoutNumber : null;
}

export function notaDaIntencao(x: Intencao, y: Intencao): number | null {
  const j = jaccard(x.o_que, y.o_que);
  return j >= 0.5 ? j : null;
}


export function parear<T>(a: readonly T[], b: readonly T[], note: (x: T, y: T) => number | null): Array<[number, number]> {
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


export function entidades(summary: string): Set<string> {
  return new Set([...summary.matchAll(ENTITY)].map((m) => m[0].replace(/\s+/g, "").toLowerCase()));
}

export interface MedidaDoPar {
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


export function medirPar(current: CheckpointContent, other: CheckpointContent, previous: CheckpointContent | null): MedidaDoPar {
  const pa = current.declaracao?.promessas ?? [];
  const pb = other.declaracao?.promessas ?? [];
  const ai = current.declaracao?.intencoes ?? [];
  const ib = other.declaracao?.intencoes ?? [];
  const pairsOfPromise = parear(pa, pb, notaDaPromessa);
  const before = entidades(previous?.rolling_summary ?? "");
  const retained = (c: CheckpointContent) => {
    const now = entidades(c.rolling_summary);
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
    intencoes_em_comum: parear(ai, ib, notaDaIntencao).length,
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

export interface NaoInferioridade {
  n: number;
  delta: number;
  limite_inferior: number;
}


export function naoInferioridade(pares: ReadonlyArray<{ n: number; braco: number; controle: number }>): NaoInferioridade | null {
  const n = pares.reduce((s, p) => s + p.n, 0);
  if (n === 0) return null;
  const delta = pares.reduce((s, p) => s + p.braco - p.controle, 0) / n;
  const variance = pares.reduce((s, p) => s + (p.braco - p.controle - delta * p.n) ** 2, 0);
  return { n, delta, limite_inferior: delta - (1.96 * Math.sqrt(variance)) / n };
}

const messageSchema = z.object({ role: z.enum(["user", "assistant"]), content: z.string() });
export type MensagemDoFechamento = z.infer<typeof messageSchema>;


export const corpusSchema = z.array(
  z.object({
    id: z.string().min(1),
    system: z.string(),
    mensagens: z.array(messageSchema).min(1),
    anterior: checkpointContentSchema.nullable().default(null),
  }),
);
export type ConversaDoCorpus = z.infer<typeof corpusSchema>[number];

/**
 * O teto de saída de cada chamada da avaliação: o `TETO_DE_SAIDA_PADRAO` do seam
 * (organização sem `maxOutputTokens`).
 */
export const TETO_DE_SAIDA_DA_AVALIACAO = 4096;

export type Formato = "ok" | "corrigido" | "recusado" | "falhou";
export type Chamar = (model: string, system: string, messages: MensagemDoFechamento[]) => Promise<{ text: string }>;

export interface AvaliacaoDaConversa {
  conversa: string;
  atual: { modelo: string; formato: Formato };
  bracos: Array<{ braco: "controle" | "sombra"; modelo: string; formato: Formato; medida: MedidaDoPar | null }>;
}


async function closeInModel(c: ConversaDoCorpus, modelLocal: string, call: Chamar) {
  try {
    const r = await fecharOTurno({
      pedir: (extra) => call(modelLocal, c.system, [...c.mensagens, { role: "user", content: CHECKPOINT_INSTRUCTION }, ...extra]),
      ajustar: tirarLinkDaReuniao,
    });
    return { formato: (r.corrigido ? "corrigido" : "ok") as Formato, content: r.content };
  } catch (err) {

    return { formato: (err instanceof FechamentoRecusado ? "recusado" : "falhou") as Formato, content: null };
  }
}

export async function avaliarConversa(
  c: ConversaDoCorpus,
  callLocal: Chamar,
  models: { agente: string; economico: string },
): Promise<AvaliacaoDaConversa> {
  const currentLocal = await closeInModel(c, models.agente, callLocal);
  const result: AvaliacaoDaConversa = { conversa: c.id, atual: { modelo: models.agente, formato: currentLocal.formato }, bracos: [] };
  if (currentLocal.content === null) return result;
  for (const [branch, modelLocal2] of [["controle", models.agente], ["sombra", models.economico]] as const) {
    const r = await closeInModel(c, modelLocal2, callLocal);
    result.bracos.push({ braco: branch, modelo: modelLocal2, formato: r.formato, medida: r.content === null ? null : medirPar(currentLocal.content, r.content, c.anterior) });
  }
  return result;
}

type Contagem = { [K in keyof MedidaDoPar]: MedidaDoPar[K] extends number ? K : never }[keyof MedidaDoPar];

const countFormats = (fs: Formato[]) => ({
  ok: fs.filter((f) => f === "ok").length,
  corrigido: fs.filter((f) => f === "corrigido").length,
  recusado: fs.filter((f) => f === "recusado").length,
  falhou: fs.filter((f) => f === "falhou").length,
});


export function resumir(evaluations: readonly AvaliacaoDaConversa[]) {
  const ofBranch = (a: AvaliacaoDaConversa, b: "controle" | "sombra") => a.bracos.find((x) => x.braco === b);
  const pares = evaluations.flatMap((a) => {
    const s = ofBranch(a, "sombra")?.medida;
    const c = ofBranch(a, "controle")?.medida;
    return s && c ? [{ s, c }] : [];
  });
  const metric = (n: Contagem, commonLocal: Contagem) =>
    naoInferioridade(pares.map(({ s, c }) => ({ n: s[n], braco: s[commonLocal], controle: c[commonLocal] })));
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
