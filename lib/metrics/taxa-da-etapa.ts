
import type { Json } from "@/lib/database.types";


export const MINIMO_DE_CASOS = 10;


export interface AtividadeDaEtapa {
  lead_id: string;
  performed_at: string;
  payload: Json;
}


export interface EtapaDaTaxa {
  id: string;
  is_won: boolean;
  is_lost: boolean;
}


export interface Janela {
  inicio: string;
  fim: string;
}


export interface TaxaDaEtapa {
  etapa_id: string;

  total: number;

  ganhos: number;

  percentual: number | null;

  sugestao: number | null;
}


function idOfStage(payload: Json, ...keys: string[]): string | null {
  if (payload === null || typeof payload !== "object" || Array.isArray(payload)) return null;
  const registration = payload as Record<string, unknown>;
  for (const key of keys) {
    const value = registration[key];
    if (typeof value === "string" && value.length > 0) return value;
  }
  return null;
}


export function calcularTaxas(
  activities: readonly AtividadeDaEtapa[],
  stages: readonly EtapaDaTaxa[],
  window: Janela,
): TaxaDaEtapa[] {
  const start = Date.parse(window.inicio);
  const end = Date.parse(window.fim);


  const outcomes = new Map<string, boolean>();
  for (const stage of stages) {
    if (stage.is_won || stage.is_lost) outcomes.set(stage.id, stage.is_won);
  }

  interface Change {
    quando: number;
    de: string | null;
    para: string | null;
  }
  const byDeal = new Map<string, Change[]>();

  for (const activity of activities) {
    const when = Date.parse(activity.performed_at);
    if (!Number.isFinite(when) || when < start || when > end) continue;
    const changes = byDeal.get(activity.lead_id) ?? [];
    changes.push({
      quando: when,
      de: idOfStage(activity.payload, "from_stage_id", "de"),
      para: idOfStage(activity.payload, "to_stage_id", "para"),
    });
    byDeal.set(activity.lead_id, changes);
  }

  const count = new Map<string, { total: number; ganhos: number }>();

  for (const changes of byDeal.values()) {
    changes.sort((a, b) => a.quando - b.quando);



    let destination: string | null = null;
    const passed: string[] = [];
    for (const change of changes) {
      if (change.de) passed.push(change.de);
      if (change.para) {
        passed.push(change.para);
        destination = change.para;
      }
    }
    if (destination === null) continue;
    const won = outcomes.get(destination);
    if (won === undefined) continue;

    for (const stageId of new Set(passed)) {
      const current = count.get(stageId) ?? { total: 0, ganhos: 0 };
      current.total += 1;
      if (won) current.ganhos += 1;
      count.set(stageId, current);
    }
  }

  return stages.map((stage) => {
    const current = count.get(stage.id) ?? { total: 0, ganhos: 0 };
    const percentage =
      current.total > 0 ? Math.round((100 * current.ganhos) / current.total) : null;
    return {
      etapa_id: stage.id,
      total: current.total,
      ganhos: current.ganhos,
      percentual: percentage,
      sugestao: current.total >= MINIMO_DE_CASOS ? percentage : null,
    };
  });
}
