

import { NO_CURRENCY } from "@/lib/metrics/perdas";

export interface Window {
  from: string;
  to: string;
}


export interface StageActivity {
  lead_id: string;
  de: string | null;
  para: string;
  quando: string;
}


export interface WindowLead {
  id: string;
  pipeline_id: string;
  stage_id: string;
  status: "open" | "won" | "lost";
  source: string;
  value_cents: number | null;
  currency: string | null;
  created_at: string;
  closed_at: string | null;
}

export interface StageReference {
  id: string;
  nome: string;
  pipeline_id: string;
  posicao: number;
}

export interface PipelineReference {
  id: string;
  nome: string;
  posicao: number;
}

export interface StageRef {
  id: string;
  nome: string;
  posicao: number;
}

export interface ConversionRow {
  pipeline_id: string;
  funil: string;
  etapa: StageRef;

  proxima: StageRef | null;

  entraram: number;

  passaram: number;

  taxa: number | null;
  amostra: number;

  saidas_sem_entrada_na_janela: number;

  desvios: number;
}

export interface DaysToClose {
  /** Diz QUAL medida é — mediana, nunca média silenciosa. */
  medida: "mediana";
  mediana: number | null;
  p25: number | null;
  p75: number | null;
  amostra: number;

  ignorados: number;
  exclui: string;
  por_funil: Array<{
    pipeline_id: string;
    funil: string;
    mediana: number | null;
    p25: number | null;
    p75: number | null;
    amostra: number;
  }>;
}

export interface CurrencyBucket {
  moeda: string;
  quantidade: number;
  valor_cents: number;
}

export interface OriginRow {
  origem: string;
  status: "won" | "lost" | "open";
  quantidade: number;
  por_moeda: CurrencyBucket[];
}

export interface PipelineReport {
  janela: Window;

  base: string;
  conversao: {
    etapas: ConversionRow[];

    amostra: number;
    notas: string[];
  };
  dias_ate_fechar: DaysToClose;
  origem: {
    linhas: OriginRow[];

    valor_por_moeda: true;
  };
  vazio: { motivo: string } | null;
}

export const NO_ORIGIN = "no source";

const STATUS_ORDER: ReadonlyArray<WindowLead["status"]> = ["won", "lost", "open"];

function inside(moment: string | null | undefined, window: Window): boolean {
  if (!moment) return false;
  const t = Date.parse(moment);
  if (!Number.isFinite(t)) return false;
  const start = Date.parse(window.from);
  const end = Date.parse(window.to);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return false;
  return t >= start && t < end;
}

function account(map: Map<string, Set<string>>, key: string, leadId: string): void {
  const set = map.get(key);
  if (set) set.add(leadId);
  else map.set(key, new Set([leadId]));
}

function round(value: number): number {

  return Math.round(value * 10) / 10;
}


function percentile(sorted: readonly number[], p: number): number | null {
  const first = sorted[0];
  if (sorted.length === 0 || first === undefined) return null;
  if (sorted.length === 1) return round(first);
  const post = (sorted.length - 1) * p;
  const base = Math.floor(post);
  const rest = post - base;
  const current = sorted[base];
  const next = sorted[base + 1];
  if (current === undefined) return null;
  if (next === undefined) return round(current);
  return round(current + rest * (next - current));
}


export function calculateConversion(
  activities: readonly StageActivity[],
  leads: readonly WindowLead[],
  stages: readonly StageReference[],
  window: Window,
): { etapas: ConversionRow[]; amostra: number; notas: string[] } {
  const transitionsByLead = new Map<string, StageActivity[]>();
  for (const a of activities) {
    if (!a.lead_id || !a.para) continue;
    const list = transitionsByLead.get(a.lead_id);
    if (list) list.push(a);
    else transitionsByLead.set(a.lead_id, [a]);
  }
  for (const list of transitionsByLead.values()) {
    list.sort(
      (x, y) =>
        (Number.isFinite(Date.parse(x.quando)) ? Date.parse(x.quando) : 0) -
        (Number.isFinite(Date.parse(y.quando)) ? Date.parse(y.quando) : 0),
    );
  }

  const leadById = new Map<string, WindowLead>();
  for (const l of leads) leadById.set(l.id, l);



  const ids = new Set<string>([...leadById.keys(), ...transitionsByLead.keys()]);

  const entries = new Map<string, Set<string>>();
  const handoffs = new Map<string, Set<string>>();
  const withoutEntry = new Map<string, Set<string>>();

  for (const id of ids) {
    const lead = leadById.get(id);
    const transitions = transitionsByLead.get(id) ?? [];
    const createdInWindow = lead ? inside(lead.created_at, window) : false;
    const sequence: string[] = [];

    if (createdInWindow && lead) {


      const birth = transitions[0]?.de ?? lead.stage_id;
      if (birth) sequence.push(birth);
    }
    for (const t of transitions) sequence.push(t.para);

    for (const stage of new Set(sequence)) account(entries, stage, id);
    for (let i = 0; i + 1 < sequence.length; i += 1) {
      const from = sequence[i];
      const to = sequence[i + 1];
      if (from !== undefined && to !== undefined) account(handoffs, `${from}>${to}`, id);
    }

    // nunca entrou na sequência, então não pode entrar na taxa.
    const firstLocal = transitions[0];
    if (!createdInWindow && firstLocal?.de) account(withoutEntry, firstLocal.de, id);
  }

  const byPipeline = new Map<string, StageReference[]>();
  for (const e of stages) {
    const list = byPipeline.get(e.pipeline_id);
    if (list) list.push(e);
    else byPipeline.set(e.pipeline_id, [e]);
  }


  const pipelinesLive = new Set<string>();
  for (const l of leadById.values()) pipelinesLive.add(l.pipeline_id);
  const pipelineOfStage = new Map<string, string>();
  for (const [pipeline, list] of byPipeline) {
    for (const e of list) {
      pipelineOfStage.set(e.id, pipeline);
      if (entries.has(e.id) || withoutEntry.has(e.id)) pipelinesLive.add(pipeline);
    }
  }
  for (const key of handoffs.keys()) {
    const [from] = key.split(">");
    const pipeline = from ? pipelineOfStage.get(from) : undefined;
    if (pipeline) pipelinesLive.add(pipeline);
  }

  const rows: ConversionRow[] = [];
  let sample = 0;
  for (const [pipeline, list] of byPipeline) {
    if (!pipelinesLive.has(pipeline)) continue;
    const sortedLocal = [...list].sort((a, b) => Number(a.posicao) - Number(b.posicao));
    for (let i = 0; i < sortedLocal.length; i += 1) {
      const stage = sortedLocal[i];
      const nextLocal = sortedLocal[i + 1];
      if (!stage) continue;
      const entered = entries.get(stage.id)?.size ?? 0;
      const passed = nextLocal ? (handoffs.get(`${stage.id}>${nextLocal.id}`)?.size ?? 0) : 0;

      const deviations = deviationsOf(stage.id, handoffs, nextLocal?.id ?? null);
      const rate = entered > 0 && nextLocal ? passed / entered : null;
      sample += entered;
      rows.push({
        pipeline_id: pipeline,
        funil: "",
        etapa: { id: stage.id, nome: stage.nome, posicao: Number(stage.posicao) },
        proxima: nextLocal
          ? { id: nextLocal.id, nome: nextLocal.nome, posicao: Number(nextLocal.posicao) }
          : null,
        entraram: entered,
        passaram: passed,
        taxa: rate,
        amostra: entered,
        saidas_sem_entrada_na_janela: withoutEntry.get(stage.id)?.size ?? 0,
        desvios: deviations,
      });
    }
  }

  const notes = [
    "Count by distinct lead in each column; the rate is passed ÷ entered, with the row's own sample.",
    "Entered = created in the stage or moved into it WITHIN the window; exits by those who were already there before go in saidas_sem_entrada_na_janela.",
    "Only counts moving to the immediately following stage by position; skips and step-backs go in desvios.",
  ];
  return { etapas: rows, amostra: sample, notas: notes };
}

function deviationsOf(
  stageId: string,
  handoffs: Map<string, Set<string>>,
  nextId: string | null,
): number {
  let total = 0;
  const prefix = `${stageId}>`;
  for (const [key, set] of handoffs) {
    if (!key.startsWith(prefix)) continue;
    const destination = key.slice(prefix.length);
    if (nextId !== null && destination === nextId) continue;
    total += set.size;
  }
  return total;
}


export function calculateDaysToClose(
  leads: readonly WindowLead[],
  window: Window,
  pipelines: readonly PipelineReference[] = [],
): DaysToClose {
  const names = new Map(pipelines.map((f) => [f.id, f.nome]));
  const exclude = "Only wins closed in the window: open and lost ones are left out.";

  const samples: number[] = [];
  const byPipeline = new Map<string, number[]>();
  let ignored = 0;

  for (const lead of leads) {
    if (lead.status !== "won" || !inside(lead.closed_at, window)) continue;
    const startLocal = Date.parse(lead.created_at);
    const end = Date.parse(lead.closed_at ?? "");
    if (!Number.isFinite(startLocal) || !Number.isFinite(end)) {
      ignored += 1;
      continue;
    }
    const days = (end - startLocal) / 86_400_000;

    if (days < 0) {
      ignored += 1;
      continue;
    }
    const roundedDays = round(days);
    samples.push(roundedDays);
    const list = byPipeline.get(lead.pipeline_id);
    if (list) list.push(roundedDays);
    else byPipeline.set(lead.pipeline_id, [roundedDays]);
  }

  samples.sort((a, b) => a - b);
  const sort = (l: number[]) => [...l].sort((a, b) => a - b);

  return {
    medida: "mediana",
    mediana: percentile(samples, 0.5),
    p25: percentile(samples, 0.25),
    p75: percentile(samples, 0.75),
    amostra: samples.length,
    ignorados: ignored,
    exclui: exclude,
    por_funil: [...byPipeline.entries()]
      .map(([pipeline_id, list]) => {
        const sortedLocal1 = sort(list);
        return {
          pipeline_id,
          funil: names.get(pipeline_id) ?? pipeline_id,
          mediana: percentile(sortedLocal1, 0.5),
          p25: percentile(sortedLocal1, 0.25),
          p75: percentile(sortedLocal1, 0.75),
          amostra: sortedLocal1.length,
        };
      })
      .sort((a, b) => a.funil.localeCompare(b.funil, "pt-BR")),
  };
}


export function calculateOrigin(
  leads: readonly WindowLead[],
  window: Window,
): OriginRow[] {
  const inWindow = leads.filter(
    (l) => inside(l.created_at, window) || inside(l.closed_at, window),
  );

  const quantity = new Map<string, Map<WindowLead["status"], number>>();
  const currencies = new Map<string, Map<WindowLead["status"], Map<string, CurrencyBucket>>>();

  for (const lead of inWindow) {
    const origin = lead.source?.trim() || NO_ORIGIN;
    const byStatus = quantity.get(origin) ?? new Map<WindowLead["status"], number>();
    byStatus.set(lead.status, (byStatus.get(lead.status) ?? 0) + 1);
    quantity.set(origin, byStatus);

    const statusMap =
      currencies.get(origin) ??
      new Map<WindowLead["status"], Map<string, CurrencyBucket>>();
    const bucketStatus = statusMap.get(lead.status) ?? new Map<string, CurrencyBucket>();
    const currency = lead.currency?.trim() || NO_CURRENCY;
    const bucket = bucketStatus.get(currency) ?? { moeda: currency, quantidade: 0, valor_cents: 0 };
    bucket.quantidade += 1;
    bucket.valor_cents += lead.value_cents ?? 0;
    bucketStatus.set(currency, bucket);
    statusMap.set(lead.status, bucketStatus);
    currencies.set(origin, statusMap);
  }

  const rows: OriginRow[] = [];
  for (const origin of [...quantity.keys()].sort((a, b) => a.localeCompare(b, "pt-BR"))) {
    const byStatus = quantity.get(origin);
    if (!byStatus) continue;
    const statusSeen = STATUS_ORDER.filter((s) => byStatus.has(s));
    for (const status of statusSeen) {
      const bucketStatus = currencies.get(origin)?.get(status);
      const byCurrency = [...(bucketStatus?.values() ?? [])].sort((a, b) => {

        const withoutA = Number(a.moeda === NO_CURRENCY);
        const withoutB = Number(b.moeda === NO_CURRENCY);
        if (withoutA !== withoutB) return withoutA - withoutB;
        return a.moeda.localeCompare(b.moeda, "pt-BR");
      });
      rows.push({
        origem: origin,
        status,
        quantidade: byStatus.get(status) ?? 0,
        por_moeda: byCurrency,
      });
    }
  }
  return rows;
}


export function buildPipelineReport(entry: {
  janela: Window;
  atividades: readonly StageActivity[];
  leads: readonly WindowLead[];
  etapas: readonly StageReference[];
  funis?: readonly PipelineReference[];
}): PipelineReport {
  const { janela: window, atividades: activities, leads, etapas: stages } = entry;
  const pipelines = entry.funis ?? [];
  const conversion = calculateConversion(activities, leads, stages, window);
  const names = new Map(pipelines.map((f) => [f.id, f.nome]));
  for (const row of conversion.etapas) row.funil = names.get(row.pipeline_id) ?? row.pipeline_id;

  const withoutValue = leads.length === 0 && activities.length === 0;

  return {
    janela: window,
    base: "Deals created OR closed in the window; stage moves recorded in the window.",
    conversao: conversion,
    dias_ate_fechar: calculateDaysToClose(leads, window, pipelines),
    origem: { linhas: calculateOrigin(leads, window), valor_por_moeda: true },
    vazio: withoutValue
      ? {
          motivo:
            "No deal read in the window: no stage move, no win, loss or open deal in the period. This is 'no data', not 'zero conversion' — the rate stays null until a sample arrives.",
        }
      : null,
  };
}


export function emptyReport(window: Window): PipelineReport {
  return buildPipelineReport({ janela: window, atividades: [], leads: [], etapas: [], funis: [] });
}

/** Guarda de sanidade: nenhum número não-finite vaza para a tela. */
export function hasNaN(value: unknown): boolean {
  if (typeof value === "number") return !Number.isFinite(value);
  if (Array.isArray(value)) return value.some(hasNaN);
  if (value && typeof value === "object") return Object.values(value).some(hasNaN);
  return false;
}
