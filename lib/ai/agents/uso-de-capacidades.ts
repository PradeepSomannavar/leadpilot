
import { COVERED_BY_NATIVE_TOOL } from "@/lib/mcp/tools/ferramentas-do-harness";
import type { ToolRisk } from "@/lib/mcp/tools/pacotes";


export interface UsageRow {
  tool_name: string;
  total: number;
  falhas: number;
  em_teste: number;
  ultima_vez: string | null;
}


export interface KnownCapability {
  name: string;
  rotulo: string;
  o_que_toca: string;
  risco: ToolRisk;
}

export type UsageSignal =
  | "fora_da_configuracao"
  | "so_falha"
  | "falhando"
  | "nunca_usada"
  | "recem_ligada"
  | "so_em_teste"
  | "saudavel";

export interface CapabilityWithUsage extends KnownCapability {
  ligada: boolean;
  total: number;
  falhas: number;
  em_teste: number;
  ultima_vez: string | null;
  sinal: UsageSignal;

  recomendacao: string;
}


const SEVERITY: Record<UsageSignal, number> = {
  so_falha: 0,
  falhando: 1,
  fora_da_configuracao: 2,
  nunca_usada: 3,
  so_em_teste: 4,
  saudavel: 5,

  recem_ligada: 6,
};

function classify(
  enabled: boolean,
  usage: UsageRow | undefined,
  recentConfiguration: boolean,
): UsageSignal {
  const total = usage?.total ?? 0;
  const failures = usage?.falhas ?? 0;
  const inTest = usage?.em_teste ?? 0;



  if (total === 0) return recentConfiguration ? "recem_ligada" : "nunca_usada";
  if (failures === total) return "so_falha";
  if (failures > 0) return "falhando";
  if (!enabled) return "fora_da_configuracao";
  if (inTest === total) return "so_em_teste";
  return "saudavel";
}

function recommend(
  signal: UsageSignal,
  usage: { total: number; falhas: number; em_teste: number },
  windowInDays: number,
): string {
  if (signal === "recem_ligada") {
    return "Turned on recently. There hasn't been a support interaction where it was useful yet — check back here in a few days.";
  }
  switch (signal) {
    case "so_falha":
      return usage.total === 1
        ? "The only attempt failed. Open the run to see the reason — meanwhile the agent keeps trying and failing."
        : `All ${usage.total} attempts failed. Open the runs to see the reason — meanwhile the agent keeps trying and failing.`;
    case "falhando":
      return `${usage.falhas} of ${usage.total} attempts failed. It's worth opening the runs to understand what's stopping it.`;
    case "fora_da_configuracao":


      return "The agent used this capability without it being turned on in this configuration. Either it was turned off after already being used, or it's the human-help request — the system offers that one on its own when handoff to a person is enabled.";
    case "nunca_usada":
      return `On and never used in the last ${windowInDays} days. It takes up one of the slots and competes with the others when the agent chooses what to do — consider turning it off.`;
    case "so_em_teste":
      return "It's only been used in your tests. No real support interaction has needed it yet.";
    case "saudavel":
      return usage.em_teste > 0
        ? `${usage.total} uses, no failures (${usage.em_teste} in tests).`
        : `${usage.total} uses, no failures.`;
  }
}

export interface BuildUsageInput {

  ligadas: ReadonlyArray<string>;
  catalogo: ReadonlyArray<KnownCapability>;
  linhas: ReadonlyArray<UsageRow>;
  janelaEmDias: number;

  configuradaEm?: string | null;

  agora?: number;
}


export function buildCapabilityUsage(input: BuildUsageInput): CapabilityWithUsage[] {
  const { ligadas: enabledItems, catalogo: catalog, linhas: rows, janelaEmDias: windowInDays, configuradaEm: configuredAt } = input;

  const now = input.agora ?? Date.now();
  const recentConfiguration =
    configuredAt != null &&
    now - new Date(configuredAt).getTime() < windowInDays * 86_400_000;

  const usageByName = new Map(rows.map((l) => [l.tool_name, l]));
  const enabledSet = new Set(enabledItems);

  const names = new Set<string>([...enabledItems, ...rows.map((l) => l.tool_name)]);
  const byName = new Map(catalog.map((c) => [c.name, c]));

  const result: CapabilityWithUsage[] = [];
  for (const name of names) {
    const usage = usageByName.get(name);
    const enabled = enabledSet.has(name);
    const known = byName.get(name);
    const signal = classify(enabled, usage, recentConfiguration);
    const total = usage?.total ?? 0;
    const failures = usage?.falhas ?? 0;
    const inTest = usage?.em_teste ?? 0;


    const covered = COVERED_BY_NATIVE_TOOL[name];
    const recommendation =
      covered !== undefined && signal === "nunca_usada"
        ? covered.nota
        : recommend(signal, { total, falhas: failures, em_teste: inTest }, windowInDays);

    result.push({
      name,


      rotulo: known?.rotulo ?? name,
      o_que_toca: known?.o_que_toca ?? "Capability removed from the system",
      risco: known?.risco ?? "atencao",
      ligada: enabled,
      total,
      falhas: failures,
      em_teste: inTest,
      ultima_vez: usage?.ultima_vez ?? null,
      sinal: signal,
      recomendacao: recommendation,
    });
  }

  return result.sort((a, b) => {
    const bySeverity = SEVERITY[a.sinal] - SEVERITY[b.sinal];
    if (bySeverity !== 0) return bySeverity;
    if (b.total !== a.total) return b.total - a.total;
    return a.rotulo.localeCompare(b.rotulo, "pt-BR");
  });
}


export interface TermRow {
  tool_name: string;
  termo: string;
  total: number;
  falhas: number;
  ultima_vez: string | null;
}


export interface TermWithoutResults {
  tool_name: string;
  termo: string;
  total: number;
  falhas: number;

  taxa_de_falha: number;
  ultima_vez: string | null;
}


export function termsWithoutResults(
  rows: ReadonlyArray<TermRow>,
): TermWithoutResults[] {
  return rows
    .filter((l) => l.falhas > 0)
    .map((l) => ({
      tool_name: l.tool_name,
      termo: l.termo,
      total: l.total,
      falhas: l.falhas,
      taxa_de_falha: l.total > 0 ? l.falhas / l.total : 0,
      ultima_vez: l.ultima_vez,
    }))
    .sort(
      (a, b) =>
        b.falhas - a.falhas ||
        b.taxa_de_falha - a.taxa_de_falha ||
        a.termo.localeCompare(b.termo, "pt-BR"),
    );
}


export function summarizeUsage(capabilities: ReadonlyArray<CapabilityWithUsage>): {
  usos: number;
  falhas: number;
  precisam_de_atencao: number;
} {
  return {
    usos: capabilities.reduce((acc, c) => acc + c.total, 0),
    falhas: capabilities.reduce((acc, c) => acc + c.falhas, 0),

    precisam_de_atencao: capabilities.filter(
      (c) => c.sinal === "so_falha" || c.sinal === "falhando" || c.sinal === "nunca_usada",
    ).length,
  };
}
